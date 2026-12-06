package com.chengliuxiang.amour.web.model.vo.login;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 发送登录邮箱验证码请求。
 *
 * <p>接口不返回该邮箱是否已注册：无论是否可发送都返回成功，只在真正发送失败时给出统一错误。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SendLoginEmailCodeReqVO {

    /**
     * 登录邮箱，格式与长度在服务端统一校验。
     */
    private String email;
}
