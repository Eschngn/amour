package com.chengliuxiang.amour.web.model.vo.login;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.NotBlank;

/**
 * 邮箱 + 验证码登录请求。
 *
 * <p>验证码登录不需要密码，验证码只能用于 LOGIN 用途，一次使用后立即失效。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class EmailCodeLoginReqVO {

    /**
     * 登录邮箱，格式与长度在服务端统一校验。
     */
    private String email;

    @NotBlank(message = "验证码不能为空")
    private String code;
}
