package com.chengliuxiang.amour.web.model.vo.login;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.NotBlank;
import javax.validation.constraints.Size;

/**
 * 邮箱 + 密码登录请求。
 *
 * <p>密码沿用现有 RSA-OAEP 一次性挑战加密，不新增明文密码通道；
 * 校验规则与用户名密码登录完全一致（同一个 user.password + BCrypt）。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class EmailPasswordLoginReqVO {

    /**
     * 登录邮箱，格式与长度在服务端统一校验。
     */
    private String email;

    @NotBlank(message = "登录挑战不能为空")
    @Size(max = 64, message = "登录挑战格式错误")
    private String challengeId;

    @NotBlank(message = "加密密码不能为空")
    @Size(max = 1024, message = "加密密码格式错误")
    private String encryptedPassword;
}
