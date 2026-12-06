package com.chengliuxiang.amour.common.enums;

import java.util.Locale;

/**
 * 邮箱验证码用途。
 *
 * <p>验证码与「用途 + 归属主体 + 规范化邮箱」三者绑定，
 * 拿到登录验证码不能用来改绑邮箱，拿到绑定验证码也不能用来登录。</p>
 */
public enum EmailVerificationPurpose {

    /** 登录：凭邮箱 + 验证码登录，不依赖密码。 */
    LOGIN,

    /** 绑定或更换邮箱：验证码发送到「待绑定的新地址」。 */
    BIND,

    /** 清除邮箱：验证码发送到「当前已绑定地址」。 */
    CLEAR;

    /**
     * 解析前端传入的用途字符串。
     *
     * @return 匹配的用途；为空或未知时返回 null，由调用方给出统一业务错误
     */
    public static EmailVerificationPurpose parse(String raw) {
        if (raw == null) {
            return null;
        }
        String normalized = raw.trim().toUpperCase(Locale.ROOT);
        for (EmailVerificationPurpose purpose : values()) {
            if (purpose.name().equals(normalized)) {
                return purpose;
            }
        }
        return null;
    }
}
