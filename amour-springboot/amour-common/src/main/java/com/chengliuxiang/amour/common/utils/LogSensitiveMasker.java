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
     */
    private static final String SENSITIVE_FIELDS =
            "token|tokenHash|encryptedPassword|password|privateKey|secretKey|accessKey"
                    + "|email|emailCode|verificationCode|code";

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
        return maskEmailAddress(maskTextField(maskJsonField(text)));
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
