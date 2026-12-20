package com.chengliuxiang.amour.web.service.impl;

import cn.dev33.satoken.stp.SaTokenInfo;
import cn.dev33.satoken.stp.StpUtil;
import cn.hutool.core.util.StrUtil;
import com.chengliuxiang.amour.common.constant.FrontendPermissionConstants;
import com.chengliuxiang.amour.common.domain.dos.UserDO;
import com.chengliuxiang.amour.common.domain.mapper.UserMapper;
import com.chengliuxiang.amour.common.enums.EmailVerificationPurpose;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.exception.BizException;
import com.chengliuxiang.amour.common.service.EmailVerificationCodeService;
import com.chengliuxiang.amour.common.service.LoginCryptoService;
import com.chengliuxiang.amour.common.utils.EmailUtil;
import com.chengliuxiang.amour.common.utils.Response;
import com.chengliuxiang.amour.web.model.vo.login.EmailCodeLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.EmailPasswordLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.LoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.LoginRespVO;
import com.chengliuxiang.amour.web.model.vo.login.SendLoginEmailCodeReqVO;
import com.chengliuxiang.amour.common.notify.EmailVerificationMailer;
import com.chengliuxiang.amour.web.service.LoginService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import javax.annotation.Resource;
import java.util.Objects;

@Service
@Slf4j
public class LoginServiceImpl implements LoginService {

    private static final String DEFAULT_DISPLAY_NAME = "恋人";

    @Resource
    private UserMapper userMapper;

    @Resource
    private PasswordEncoder passwordEncoder;

    @Resource
    private LoginCryptoService loginCryptoService;

    @Resource
    private EmailVerificationCodeService emailVerificationCodeService;

    @Resource
    private EmailVerificationMailer emailVerificationMailer;

    @Override
    public Response<LoginRespVO> login(LoginReqVO loginReqVO) {
        String username = loginReqVO.getUsername();
        String password = loginCryptoService.decryptPassword(
                loginReqVO.getChallengeId(), loginReqVO.getEncryptedPassword());
        UserDO userDO = userMapper.selectByUsername(username);
        if (Objects.isNull(userDO) || StrUtil.isBlank(userDO.getPassword())) {
            // 微信用户没有密码，不能通过账号密码登录。
            throw new BizException(ResponseCodeEnum.USERNAME_OR_PWD_ERROR);
        }
        boolean isPasswordCorrect = passwordEncoder.matches(password, userDO.getPassword());
        if (!isPasswordCorrect) {
            throw new BizException(ResponseCodeEnum.USERNAME_OR_PWD_ERROR);
        }
        return Response.success(doLogin(userDO));
    }

    @Override
    public Response<LoginRespVO> loginByEmailPassword(EmailPasswordLoginReqVO reqVO) {
        String email = requireValidEmail(reqVO.getEmail());
        String password = loginCryptoService.decryptPassword(
                reqVO.getChallengeId(), reqVO.getEncryptedPassword());
        UserDO userDO = userMapper.selectByEmail(email);
        // 邮箱不存在、已注销或尚未设置密码都返回同一个错误，避免暴露邮箱是否已注册。
        if (Objects.isNull(userDO) || StrUtil.isBlank(userDO.getPassword())) {
            throw new BizException(ResponseCodeEnum.USERNAME_OR_PWD_ERROR);
        }
        if (!passwordEncoder.matches(password, userDO.getPassword())) {
            throw new BizException(ResponseCodeEnum.USERNAME_OR_PWD_ERROR);
        }
        // 密码已验证通过才提示平台管理员不可邮箱登录，避免成为邮箱枚举信号。
        assertEmailLoginAllowed(userDO);
        return Response.success(doLogin(userDO));
    }

    @Override
    public Response<LoginRespVO> loginByEmailCode(EmailCodeLoginReqVO reqVO) {
        String email = requireValidEmail(reqVO.getEmail());
        UserDO userDO = userMapper.selectByEmail(email);
        if (Objects.isNull(userDO)) {
            throw new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_INVALID);
        }
        // 验证码按 LOGIN 用途 + 邮箱绑定，校验通过即一次性失效。
        emailVerificationCodeService.verifyAndConsume(
                EmailVerificationPurpose.LOGIN, EmailVerificationCodeService.ANONYMOUS_SUBJECT,
                email, reqVO.getCode());
        assertEmailLoginAllowed(userDO);
        return Response.success(doLogin(userDO));
    }

    @Override
    public Response<Void> sendLoginEmailCode(SendLoginEmailCodeReqVO reqVO) {
        String email = requireValidEmail(reqVO.getEmail());
        // 无论邮箱是否已注册都先占用发送名额，保证限流行为一致，不通过响应差异泄露注册状态。
        emailVerificationCodeService.reserveSend(
                EmailVerificationPurpose.LOGIN, EmailVerificationCodeService.ANONYMOUS_SUBJECT, email);

        UserDO userDO = userMapper.selectByEmail(email);
        if (!isEmailLoginEligible(userDO)) {
            // 未注册、已注销或平台管理员：静默成功，不发送也不保存验证码。
            return Response.success();
        }
        String code = emailVerificationCodeService.generateCode();
        try {
            emailVerificationMailer.sendVerificationCode(email, code, EmailVerificationPurpose.LOGIN);
        } catch (BizException e) {
            emailVerificationCodeService.discardCode(
                    EmailVerificationPurpose.LOGIN, EmailVerificationCodeService.ANONYMOUS_SUBJECT, email);
            throw e;
        }
        emailVerificationCodeService.storeCode(
                EmailVerificationPurpose.LOGIN, EmailVerificationCodeService.ANONYMOUS_SUBJECT, email, code);
        return Response.success();
    }

    @Override
    public Response<Void> logout() {
        StpUtil.logout();
        return Response.success();
    }

    /**
     * 邮箱登录只接受「已绑定邮箱、状态正常且不是平台管理员」的用户。
     *
     * <p>平台管理员继续走后台登录入口，项目没有为管理员设计邮箱登录。</p>
     */
    private boolean isEmailLoginEligible(UserDO userDO) {
        return userDO != null
                && !Boolean.TRUE.equals(userDO.getIsDeleted())
                && !Boolean.TRUE.equals(userDO.getIsPlatformAdmin());
    }

    private void assertEmailLoginAllowed(UserDO userDO) {
        if (!isEmailLoginEligible(userDO)) {
            throw new BizException(ResponseCodeEnum.EMAIL_LOGIN_NOT_ALLOWED);
        }
    }

    private String requireValidEmail(String rawEmail) {
        String email = EmailUtil.normalize(rawEmail);
        if (!EmailUtil.isValid(email)) {
            throw new BizException(ResponseCodeEnum.EMAIL_FORMAT_INVALID);
        }
        return email;
    }

    /**
     * 复用现有 Sa-Token 登录、权限与会话返回逻辑。
     */
    private LoginRespVO doLogin(UserDO userDO) {
        StpUtil.login(userDO.getId());
        SaTokenInfo tokenInfo = StpUtil.getTokenInfo();
        return buildLoginResp(userDO, tokenInfo.tokenValue);
    }

    private LoginRespVO buildLoginResp(UserDO user, String token) {
        return LoginRespVO.builder()
                .token(token)
                .amourId(user.getAmourId())
                .username(user.getUsername())
                .displayName(StrUtil.blankToDefault(user.getDisplayName(), DEFAULT_DISPLAY_NAME))
                .avatar(StrUtil.blankToDefault(user.getAvatar(), ""))
                .permissions(FrontendPermissionConstants.QUERY_PERMISSIONS)
                .platformAdmin(Boolean.TRUE.equals(user.getIsPlatformAdmin()))
                .build();
    }
}
