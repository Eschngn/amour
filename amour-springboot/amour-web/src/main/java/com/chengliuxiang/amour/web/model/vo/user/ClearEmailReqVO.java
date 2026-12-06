package com.chengliuxiang.amour.web.model.vo.user;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.NotBlank;

/**
 * 清除已绑定邮箱请求。
 *
 * <p>清除同样必须通过验证码验证：验证码发送到当前已绑定地址，不能静默绕过。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ClearEmailReqVO {

    /**
     * 发送到当前已绑定邮箱的验证码。
     */
    @NotBlank(message = "验证码不能为空")
    private String code;
}
