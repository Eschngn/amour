package com.chengliuxiang.amour.web.service;

import com.chengliuxiang.amour.common.utils.Response;
import com.chengliuxiang.amour.web.model.vo.login.EmailCodeLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.EmailPasswordLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.LoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.LoginRespVO;
import com.chengliuxiang.amour.web.model.vo.login.SendLoginEmailCodeReqVO;

public interface LoginService {

    /**
     * 前台用户登录（用户名 + 密码）
     */
    Response<LoginRespVO> login(LoginReqVO loginReqVO);

    /**
     * 邮箱 + 密码登录。密码沿用同一个 user.password 与 BCrypt 校验规则。
     */
    Response<LoginRespVO> loginByEmailPassword(EmailPasswordLoginReqVO reqVO);

    /**
     * 邮箱 + 验证码登录，不需要密码。
     */
    Response<LoginRespVO> loginByEmailCode(EmailCodeLoginReqVO reqVO);

    /**
     * 发送登录邮箱验证码。
     *
     * <p>接口不返回该邮箱是否已注册：无论是否可发送都返回成功，只有邮件发送本身失败才报错。</p>
     */
    Response<Void> sendLoginEmailCode(SendLoginEmailCodeReqVO reqVO);

    /**
     * 登出
     */
    Response<Void> logout();
}
