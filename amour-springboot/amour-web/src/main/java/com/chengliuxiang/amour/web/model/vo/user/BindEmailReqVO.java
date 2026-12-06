package com.chengliuxiang.amour.web.model.vo.user;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.NotBlank;

/**
 * 绑定或更换邮箱请求。
 *
 * <p>身份来自服务端会话，请求体不接受 userId；邮箱与验证码格式在服务端统一校验。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class BindEmailReqVO {

    /**
     * 待绑定的新邮箱。
     */
    private String email;

    /**
     * 发送到该新邮箱的验证码。
     */
    @NotBlank(message = "验证码不能为空")
    private String code;
}
