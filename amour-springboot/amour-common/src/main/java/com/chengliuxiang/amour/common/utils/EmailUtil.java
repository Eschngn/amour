package com.chengliuxiang.amour.common.utils;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 邮箱规范化与格式校验工具。
 *
 * <p>写入数据库前统一 trim + 小写，保证「忽略大小写查重」在应用层和数据库层行为一致：
 * 数据库侧由 {@code idx_user_email_unique}（COLLATE NOCASE）兜底并发重复绑定。</p>
 */
public final class EmailUtil {

    /**
     * 邮箱最大长度，超出直接判定为格式非法，避免超长输入进入数据库。
     */
    public static final int MAX_LENGTH = 128;

    /**
     * 宽松但足以拦截明显错误的格式：本地部分 + @ + 域名 + 顶级域。
     * 不做 RFC 全量校验，避免把合法但少见的地址误判为非法。
     */
    private static final Pattern EMAIL_PATTERN = Pattern.compile(
            "^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}$");

    private EmailUtil() {
    }

    /**
     * 规范化邮箱：去除首尾空白并统一转为小写。
     *
     * @param raw 用户输入，允许为 null
     * @return 规范化后的邮箱；输入为空白时返回 null
     */
    public static String normalize(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed.toLowerCase(Locale.ROOT);
    }

    /**
     * 判断规范化后的邮箱是否可用（长度与格式）。
     *
     * @param normalized 已规范化的邮箱，允许为 null
     */
    public static boolean isValid(String normalized) {
        if (normalized == null || normalized.isEmpty() || normalized.length() > MAX_LENGTH) {
            return false;
        }
        // 「..」与首尾「.」在多数邮件服务商不可投递，直接拒绝。
        if (normalized.contains("..") || normalized.startsWith(".") || normalized.contains(".@")
                || normalized.contains("@.") || normalized.endsWith(".")) {
            return false;
        }
        return EMAIL_PATTERN.matcher(normalized).matches();
    }
}
