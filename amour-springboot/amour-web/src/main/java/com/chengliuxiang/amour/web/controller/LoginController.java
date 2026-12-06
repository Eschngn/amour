package com.chengliuxiang.amour.web.controller;

import com.chengliuxiang.amour.common.aspect.ApiOperationLog;
import com.chengliuxiang.amour.common.model.login.LoginChallengeVO;
import com.chengliuxiang.amour.common.service.LoginCryptoService;
import com.chengliuxiang.amour.common.utils.Response;
import cn.dev33.satoken.stp.StpUtil;
import com.chengliuxiang.amour.web.model.vo.login.EmailCodeLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.EmailPasswordLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.LoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.LoginRespVO;
import com.chengliuxiang.amour.web.model.vo.login.SendLoginEmailCodeReqVO;
import com.chengliuxiang.amour.web.service.LoginService;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.annotation.Resource;

@RestController
@RequestMapping("/login")
public class LoginController {

    @Resource
    private LoginService loginService;

    @Resource
    private LoginCryptoService loginCryptoService;

    @PostMapping("/challenge")
    @ApiOperationLog(description = "获取用户登录挑战码")
    public Response<LoginChallengeVO> challenge() {
        return Response.success(loginCryptoService.createChallenge());
    }

    @PostMapping("/userLogin")
    @ApiOperationLog(description = "用户登录")
    public Response<LoginRespVO> login(@RequestBody @Validated LoginReqVO loginReqVO) {
        return loginService.login(loginReqVO);
    }

    @PostMapping("/email/code/send")
    @ApiOperationLog(description = "发送登录邮箱验证码")
    public Response<Void> sendEmailCode(@RequestBody @Validated SendLoginEmailCodeReqVO reqVO) {
        return loginService.sendLoginEmailCode(reqVO);
    }

    @PostMapping("/emailPasswordLogin")
    @ApiOperationLog(description = "邮箱密码登录")
    public Response<LoginRespVO> loginByEmailPassword(
            @RequestBody @Validated EmailPasswordLoginReqVO reqVO) {
        return loginService.loginByEmailPassword(reqVO);
    }

    @PostMapping("/emailCodeLogin")
    @ApiOperationLog(description = "邮箱验证码登录")
    public Response<LoginRespVO> loginByEmailCode(@RequestBody @Validated EmailCodeLoginReqVO reqVO) {
        return loginService.loginByEmailCode(reqVO);
    }

    @PostMapping("/logout")
    @ApiOperationLog(description = "用户退出登录")
    public Response<Void> logout() {
        return loginService.logout();
    }

    /**
     * 查询当前请求携带的前台 token 是否仍然有效。
     * 该接口不要求登录，失效 token 只返回 false，避免公共页面刷新时被重定向。
     */
    @PostMapping("/status")
    @ApiOperationLog(description = "查询登录状态")
    public Response<Boolean> status() {
        return Response.success(StpUtil.isLogin());
    }
}
