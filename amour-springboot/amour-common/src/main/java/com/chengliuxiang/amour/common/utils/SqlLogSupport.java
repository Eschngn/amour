package com.chengliuxiang.amour.common.utils;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * SQL 日志的安全展示工具。
 *
 * <p>参数名来自 MyBatis 的 ParameterMapping，不解析、不替换 SQL 中的 {@code ?}；
 * 敏感字段按字段名整体掩码，无法可靠识别参数名的语句由调用方退化为 SQL 模板。</p>
 */
public final class SqlLogSupport {

    /**
     * SQL 模板最大输出长度。
     */
    public static final int MAX_SQL_LENGTH = 4000;

    /**
     * 单个参数/单行结果的最大输出长度。
     */
    public static final int MAX_FIELD_LENGTH = 240;

    /**
     * 查询结果最多展示的行数。
     */
    public static final int MAX_RESULT_ROWS = 5;

    /**
     * 查询结果摘要的最大总长度。
     */
    public static final int MAX_RESULT_LENGTH = 1500;

    /**
     * 无法可靠识别参数名时使用的提示。
     */
    public static final String HIDDEN_PARAMS_NOTE =
            "绑定值已隐藏（无法可靠识别参数名，请结合 SQL 模板排查）";

    private static final Set<String> SENSITIVE_PROPERTIES = new HashSet<>(Arrays.asList(
            "password", "pwd", "passwd", "passwordhash", "encryptedpassword",
            "encryptedcurrentpassword", "encryptednewpassword", "currentpassword",
            "newpassword", "confirmpassword", "token", "tokenhash", "invitationtoken",
            "sessiontoken", "accesstoken", "refreshtoken", "secret", "secretkey",
            "accesskey", "privatekey", "sessionkey", "openid", "openidwechat",
            "wechatopenid", "email", "emailcode", "verificationcode", "code"));

    /**
     * MyBatis 自动生成的参数名（param1、arg0）以及 MyBatis-Plus 的 ew/et 包装器
     * 无法从名字判断业务含义，统一退化为模板日志。
     */
    private static final Set<String> OPAQUE_PROPERTIES = new HashSet<>(Arrays.asList(
            "ew", "et", "param", "wrapper"));

    private SqlLogSupport() {
    }

    /**
     * 判断参数名是否属于敏感字段。
     */
    public static boolean isSensitiveProperty(String property) {
        String normalized = normalizeProperty(property);
        if (normalized.isEmpty()) {
            return false;
        }
        if (SENSITIVE_PROPERTIES.contains(normalized)) {
            return true;
        }
        // password / token / secret / openid 常作为后缀出现，如 oldPassword、invitationToken。
        return normalized.endsWith("password") || normalized.endsWith("token")
                || normalized.endsWith("secret") || normalized.endsWith("openid")
                || normalized.endsWith("verificationcode");
    }

    /**
     * 判断参数名是否无法可靠映射到业务字段。
     */
    public static boolean isOpaqueProperty(String property) {
        if (property == null) {
            return true;
        }
        String raw = property.trim().toLowerCase(Locale.ROOT).replace("_", "");
        // MyBatis-Plus Wrapper 用 MPGENVAL1 这类占位名承载条件值，无法判断真实业务字段。
        if (raw.contains("paramnamevaluepairs") || raw.contains("mpgenval")) {
            return true;
        }
        String normalized = normalizeProperty(property);
        if (normalized.isEmpty()) {
            return true;
        }
        if (OPAQUE_PROPERTIES.contains(normalized)) {
            return true;
        }
        return normalized.matches("param\\d+") || normalized.matches("arg\\d+");
    }

    /**
     * 只取属性名的最后一段，例如 et.password -> password。
     */
    public static String normalizeProperty(String property) {
        if (property == null) {
            return "";
        }
        String text = property.trim();
        int index = text.lastIndexOf('.');
        if (index >= 0) {
            text = text.substring(index + 1);
        }
        return text.replace("_", "").replace("-", "").toLowerCase(Locale.ROOT);
    }

    /**
     * 格式化单个绑定值：敏感字段整体掩码，其余值做脱敏与截断。
     */
    public static String formatParameterValue(String property, Object value) {
        if (isSensitiveProperty(property)) {
            return LogSensitiveMasker.MASK;
        }
        return formatValue(value);
    }

    /**
     * 格式化普通值（非敏感字段），仍统一屏蔽邮箱与 BCrypt 摘要。
     */
    public static String formatValue(Object value) {
        if (value == null) {
            return "null";
        }
        if (value instanceof byte[]) {
            return "<binary " + ((byte[]) value).length + " bytes>";
        }
        if (value instanceof CharSequence) {
            return maskAndAbbreviate(String.valueOf(value));
        }
        if (value instanceof Date) {
            return String.valueOf(value);
        }
        if (value.getClass().isArray()) {
            int length = Array.getLength(value);
            StringBuilder builder = new StringBuilder("<array length=").append(length).append(">");
            for (int i = 0; i < Math.min(length, 3); i++) {
                builder.append(' ').append(formatValue(Array.get(value, i)));
            }
            return builder.toString();
        }
        if (value instanceof Collection) {
            Collection<?> collection = (Collection<?>) value;
            StringBuilder builder = new StringBuilder("<collection size=")
                    .append(collection.size()).append('>');
            int index = 0;
            for (Object item : collection) {
                if (index++ >= 3) {
                    break;
                }
                builder.append(' ').append(formatValue(item));
            }
            return builder.toString();
        }
        String text = String.valueOf(value);
        if (text.length() > MAX_FIELD_LENGTH) {
            return maskAndAbbreviate(text);
        }
        // 只对字符串值做邮箱掩码；普通实体交给调用方的 JSON 序列化统一处理。
        return maskAndAbbreviate(text);
    }

    /**
     * 汇总查询结果：行数 + 前若干行业务字段，超限时明确标注截断。
     */
    public static String summarizeQueryResult(Object result) {
        if (!(result instanceof Collection)) {
            if (result == null) {
                return "返回 null";
            }
            return "返回 " + truncate(formatValue(result));
        }
        Collection<?> rows = (Collection<?>) result;
        StringBuilder builder = new StringBuilder("返回 ").append(rows.size()).append(" 行");
        if (rows.isEmpty()) {
            return builder.toString();
        }
        builder.append(" | 结果=");
        int index = 0;
        for (Object row : rows) {
            if (index >= MAX_RESULT_ROWS) {
                builder.append(" | …(仅展示前 ").append(MAX_RESULT_ROWS).append(" 行)");
                break;
            }
            builder.append(index == 0 ? "" : " | ")
                    .append("第").append(index + 1).append("行=")
                    .append(summarizeRow(row));
            index++;
        }
        return abbreviate(builder.toString(), MAX_RESULT_LENGTH);
    }

    /**
     * 单行结果序列化：整行 JSON 统一脱敏，再按字段长度上限截断。
     */
    public static String summarizeRow(Object row) {
        if (row == null) {
            return "null";
        }
        String json = JsonUtil.toJsonString(row);
        return maskAndAbbreviate(json);
    }

    /**
     * 截断 SQL 模板并标注。
     */
    public static String summarizeSql(String sql) {
        if (sql == null || sql.trim().isEmpty()) {
            return "<SQL 模板不可用>";
        }
        // 多行 SQL 压成单行，避免一条日志被拆成多行影响检索。
        // 只做 SQL 专用脱敏，保留 password = ? 这类模板占位符。
        String singleLine = sql.trim().replaceAll("\\s+", " ");
        return abbreviate(LogSensitiveMasker.maskSql(singleLine), MAX_SQL_LENGTH);
    }

    /**
     * 通用截断工具。
     */
    public static String abbreviate(String text, int maxLength) {
        if (text == null) {
            return null;
        }
        if (maxLength <= 0 || text.length() <= maxLength) {
            return text;
        }
        return text.substring(0, maxLength) + "…(已截断)";
    }

    private static String maskAndAbbreviate(String text) {
        return abbreviate(LogSensitiveMasker.mask(text), MAX_FIELD_LENGTH);
    }

    private static String truncate(String text) {
        return abbreviate(text, MAX_FIELD_LENGTH);
    }

    /**
     * 保留便于测试的不可变参数结构。
     */
    public static List<String> formatParameterPairs(List<ParamValue> params) {
        if (params == null) {
            return new ArrayList<>();
        }
        List<String> pairs = new ArrayList<>(params.size());
        for (ParamValue param : params) {
            pairs.add(param.getName() + "=" + formatParameterValue(param.getName(), param.getValue()));
        }
        return pairs;
    }

    /**
     * 参数名与绑定值。
     */
    public static final class ParamValue {
        private final String name;
        private final Object value;

        public ParamValue(String name, Object value) {
            this.name = name;
            this.value = value;
        }

        public String getName() {
            return name;
        }

        public Object getValue() {
            return value;
        }
    }
}
