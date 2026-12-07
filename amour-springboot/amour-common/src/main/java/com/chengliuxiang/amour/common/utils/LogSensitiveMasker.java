package com.chengliuxiang.amour.common.utils;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 日志脱敏工具。
 *
 * <p>邀请令牌、登录密码密文、邮箱验证码等凭证只应出现在响应体中，
 * 不允许以明文写入应用日志。邮箱属于个人信息，同样不记录完整地址。
 * 统一在日志切面出口做一次掩码，避免各控制器重复处理。</p>
 */
public final class LogSensitiveMasker {

    /**
     * 掩码占位符。
     */
    public static final String MASK = "******";

    /**
     * 需要整体掩码的字段名。邮箱验证码、邮箱地址与既有凭证字段同等对待。
     *
     * <p>覆盖登录/改密请求中的 encryptedCurrentPassword、encryptedNewPassword，
     * 以及微信登录的 sessionKey、openid 等会话凭证。</p>
     */
    private static final String SENSITIVE_FIELDS =
            "token|tokenHash|invitationToken|sessionToken|accessToken|refreshToken"
                    + "|encryptedPassword|encryptedCurrentPassword|encryptedNewPassword"
                    + "|currentPassword|newPassword|confirmPassword|password|passwordHash"
                    + "|privateKey|secretKey|accessKey|sessionKey|openid|openId|wechatOpenid"
                    + "|email|emailCode|verificationCode|code";

    /**
     * 字段名本身是否属于敏感字段，用于校验异常等非 key=value 形态的日志。
     */
    private static final Pattern SENSITIVE_FIELD_NAME_PATTERN = Pattern.compile(
            "^(?:" + SENSITIVE_FIELDS + ")$");

    /**
     * JSON 形态：{"token":"xxx"}。
     */
    private static final Pattern JSON_FIELD_PATTERN = Pattern.compile(
            "(\"(?:" + SENSITIVE_FIELDS + ")\"\\s*:\\s*\")([^\"]*)(\")");

    /**
     * Lombok toString / 查询串形态：token=xxx,
     *
     * <p>字段名前加负向回顾，避免 errorCode=、zipcode= 这类后缀相同的字段被误掩码。</p>
     */
    private static final Pattern TEXT_FIELD_PATTERN = Pattern.compile(
            "(?<![A-Za-z0-9_])((?:" + SENSITIVE_FIELDS + ")=)([^,)\\s]+)");

    /**
     * 任意位置出现的邮箱地址：异常消息、邮件发送失败信息里都会带上收件地址，
     * 统一替换为占位符，保证任何路径都不会记录完整邮箱。
     */
    private static final Pattern EMAIL_ADDRESS_PATTERN = Pattern.compile(
            "[A-Za-z0-9._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}");

    /**
     * 邮箱地址的掩码占位符。
     */
    public static final String EMAIL_MASK = "***@***";

    /**
     * 任意位置出现的 BCrypt 摘要：即使字段名被别名掉，也不能把密码摘要写进日志。
     */
    private static final Pattern BCRYPT_PATTERN = Pattern.compile(
            "\\$2[aby]\\$\\d{2}\\$[./A-Za-z0-9]{53}");

    /**
     * SQL 中内联的敏感字段字面量，例如 ORM Wrapper 直接拼出的 email = 'a@b.com'。
     *
     * <p>只处理带引号的字面量，保留 {@code password = ?} 这类占位符模板。</p>
     */
    private static final Pattern SQL_SENSITIVE_LITERAL_PATTERN = Pattern.compile(
            "(?i)(?<![A-Za-z0-9_])((?:password|passwd|pwd|token|email|emailcode|verificationcode|code"
                    + "|openid|secretkey|accesskey|privatekey|sessionkey)\\s*=\\s*')([^']*)(')");

    private LogSensitiveMasker() {
    }

    /**
     * 对文本中的敏感字段值做掩码，保留字段名便于排查问题。
     *
     * @param text 原始日志文本，允许为 null
     * @return 脱敏后的文本
     */
    public static String mask(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        return maskBcrypt(maskEmailAddress(maskTextField(maskJsonField(text))));
    }

    /**
     * 判断字段名本身是否敏感（大小写敏感，与 JSON 字段名保持一致）。
     */
    public static boolean isSensitiveFieldName(String fieldName) {
        return fieldName != null && SENSITIVE_FIELD_NAME_PATTERN.matcher(fieldName).matches();
    }

    /**
     * SQL 文本专用脱敏：保留 {@code ?} 占位符与 SQL 结构，只掩码邮箱、BCrypt 摘要
     * 和敏感字段的内联字面量。
     */
    public static String maskSql(String sql) {
        if (sql == null || sql.isEmpty()) {
            return sql;
        }
        String masked = SQL_SENSITIVE_LITERAL_PATTERN.matcher(sql)
                .replaceAll("$1" + Matcher.quoteReplacement(MASK) + "$3");
        return maskBcrypt(maskEmailAddress(masked));
    }

    /**
     * 异常堆栈整体脱敏后再写入日志，避免 cause message 中的邮箱、密码等绕过字段掩码。
     */
    public static String maskStackTrace(Throwable throwable) {
        if (throwable == null) {
            return "";
        }
        java.io.StringWriter writer = new java.io.StringWriter();
        throwable.printStackTrace(new java.io.PrintWriter(writer));
        return mask(writer.toString());
    }

    private static String maskBcrypt(String text) {
        return BCRYPT_PATTERN.matcher(text).replaceAll(MASK);
    }

    private static String maskEmailAddress(String text) {
        return EMAIL_ADDRESS_PATTERN.matcher(text).replaceAll(EMAIL_MASK);
    }

    private static String maskJsonField(String text) {
        Matcher matcher = JSON_FIELD_PATTERN.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String value = matcher.group(2);
            String replacement = value.isEmpty()
                    ? matcher.group(0)
                    : matcher.group(1) + MASK + matcher.group(3);
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }

    private static String maskTextField(String text) {
        Matcher matcher = TEXT_FIELD_PATTERN.matcher(text);
        StringBuffer buffer = new StringBuffer();
        while (matcher.find()) {
            String replacement = matcher.group(1) + MASK;
            matcher.appendReplacement(buffer, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(buffer);
        return buffer.toString();
    }
}
