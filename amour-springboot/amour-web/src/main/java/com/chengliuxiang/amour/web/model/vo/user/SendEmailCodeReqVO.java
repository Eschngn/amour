package com.chengliuxiang.amour.web.model.vo.user;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.NotBlank;
import javax.validation.constraints.Size;

/**
 * 发送邮箱验证码请求。
 *
 * <p>邮箱格式与长度在服务端统一校验，这里只做非空与长度上限，避免把用户输入回显到错误信息。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SendEmailCodeReqVO {

    /**
     * 验证码用途：BIND（绑定或更换邮箱）、CLEAR（清除已绑定邮箱）。
     */
    @NotBlank(message = "验证码用途不能为空")
    @Size(max = 16, message = "验证码用途格式错误")
    private String scene;

    /**
     * 待绑定的新邮箱。BIND 时必填；CLEAR 时忽略，服务端改用当前已绑定地址。
     *
     * <p>格式与长度统一在服务端校验并返回 EMAIL_FORMAT_INVALID，不在参数校验阶段回显用户输入。</p>
     */
    private String email;
}
