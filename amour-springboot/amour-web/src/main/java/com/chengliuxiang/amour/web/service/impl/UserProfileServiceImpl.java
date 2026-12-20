package com.chengliuxiang.amour.web.service.impl;

import cn.dev33.satoken.stp.StpUtil;
import cn.hutool.core.util.StrUtil;
import com.chengliuxiang.amour.admin.utils.AliyunOSSUtil;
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
import com.chengliuxiang.amour.web.model.vo.user.BindEmailReqVO;
import com.chengliuxiang.amour.web.model.vo.user.ChangePasswordReqVO;
import com.chengliuxiang.amour.web.model.vo.user.ClearEmailReqVO;
import com.chengliuxiang.amour.web.model.vo.user.SendEmailCodeReqVO;
import com.chengliuxiang.amour.web.model.vo.user.UpdateUserProfileReqVO;
import com.chengliuxiang.amour.web.model.vo.user.UserProfileVO;
import com.chengliuxiang.amour.common.notify.EmailVerificationMailer;
import com.chengliuxiang.amour.web.service.UserProfileService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import javax.annotation.Resource;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

@Service
@Slf4j
public class UserProfileServiceImpl implements UserProfileService {

    private static final long USERNAME_CHANGE_COOLDOWN_DAYS = 30L;
    /**
     * 用户名规则：4-20 位 ASCII 英文字母、数字或下划线，且至少包含一个英文字母。
     *
     * <p>只在实际修改用户名时校验，避免历史用户名导致仅修改昵称也被拒绝。</p>
     */
    private static final Pattern USERNAME_PATTERN =
            Pattern.compile("^(?=.*[A-Za-z])[A-Za-z0-9_]{4,20}$");
    private static final long MAX_AVATAR_SIZE = 5L * 1024 * 1024;
    private static final Set<String> ALLOWED_IMAGE_TYPES = new HashSet<>(Arrays.asList(
            "image/jpeg", "image/png", "image/webp", "image/gif"));
    private static final Set<String> ALLOWED_IMAGE_SUFFIXES = new HashSet<>(Arrays.asList(
            ".jpg", ".jpeg", ".png", ".webp", ".gif"));

    @Resource
    private UserMapper userMapper;
    @Resource
    private PasswordEncoder passwordEncoder;
    @Resource
    private LoginCryptoService loginCryptoService;
    @Resource
    private AliyunOSSUtil aliyunOSSUtil;
    @Resource
    private EmailVerificationCodeService emailVerificationCodeService;
    @Resource
    private EmailVerificationMailer emailVerificationMailer;

    @Override
    public Response<UserProfileVO> getProfile() {
        return Response.success(toProfile(getCurrentUser()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Response<UserProfileVO> updateProfile(UpdateUserProfileReqVO reqVO) {
        UserDO user = getCurrentUser();
        // 不做 trim 或字符过滤：带空格的用户名应被拒绝，而不是被静默改写。
        String username = reqVO.getUsername();
        String displayName = reqVO.getDisplayName().trim();
        boolean usernameChanged = !username.equals(user.getUsername());
        if (usernameChanged) {
            if (!USERNAME_PATTERN.matcher(username).matches()) {
                throw new BizException(ResponseCodeEnum.USERNAME_FORMAT_INVALID);
            }
            LocalDateTime now = LocalDateTime.now();
            LocalDateTime availableAt = user.getUsernameUpdateTime() == null
                    ? null : user.getUsernameUpdateTime().plusDays(USERNAME_CHANGE_COOLDOWN_DAYS);
            if (availableAt != null && now.isBefore(availableAt)) {
                throw new BizException(ResponseCodeEnum.USERNAME_CHANGE_TOO_FREQUENT);
            }
            UserDO sameUsernameUser = userMapper.selectByUsername(username);
            if (sameUsernameUser != null && !sameUsernameUser.getId().equals(user.getId())) {
                throw new BizException(ResponseCodeEnum.USERNAME_ALREADY_EXISTS);
            }
            user.setUsername(username);
            user.setUsernameUpdateTime(now);
        }

        user.setDisplayName(displayName);
        user.setUpdateTime(LocalDateTime.now());
        try {
            userMapper.save(user);
        } catch (DataIntegrityViolationException e) {
            // The pre-check handles normal conflicts; the unique index closes the race window.
            throw new BizException(ResponseCodeEnum.USERNAME_ALREADY_EXISTS);
        }
        return Response.success(toProfile(user));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Response<UserProfileVO> uploadAvatar(MultipartFile file) {
        validateAvatar(file);
        UserDO user = getCurrentUser();
        try {
            user.setAvatar(aliyunOSSUtil.uploadFile(file));
            user.setUpdateTime(LocalDateTime.now());
            userMapper.save(user);
            return Response.success(toProfile(user));
        } catch (BizException e) {
            throw e;
        } catch (Exception e) {
            log.error("上传用户头像失败", e);
            throw new BizException(ResponseCodeEnum.FILE_UPLOAD_FAILED);
        }
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Response<Void> changePassword(ChangePasswordReqVO reqVO) {
        UserDO user = getCurrentUser();
        boolean passwordSet = StrUtil.isNotBlank(user.getPassword());
        String currentPassword = null;
        if (passwordSet) {
            currentPassword = loginCryptoService.decryptPassword(
                    reqVO.getCurrentChallengeId(), reqVO.getEncryptedCurrentPassword());
            if (!passwordEncoder.matches(currentPassword, user.getPassword())) {
                throw new BizException(ResponseCodeEnum.CURRENT_PASSWORD_ERROR);
            }
        }
        String newPassword = loginCryptoService.decryptPassword(
                reqVO.getNewChallengeId(), reqVO.getEncryptedNewPassword());

        if (newPassword.length() < 6 || newPassword.length() > 64) {
            throw new BizException(ResponseCodeEnum.NEW_PASSWORD_FORMAT_INVALID);
        }
        if (passwordSet && currentPassword.equals(newPassword)) {
            throw new BizException(ResponseCodeEnum.NEW_PASSWORD_SAME);
        }

        user.setPassword(passwordEncoder.encode(newPassword));
        user.setUpdateTime(LocalDateTime.now());
        userMapper.save(user);
        StpUtil.logout(user.getId());
        return Response.success();
    }

    @Override
    public Response<Void> sendEmailCode(SendEmailCodeReqVO reqVO) {
        UserDO user = getCurrentUser();
        EmailVerificationPurpose purpose = EmailVerificationPurpose.parse(reqVO.getScene());
        if (purpose != EmailVerificationPurpose.BIND && purpose != EmailVerificationPurpose.CLEAR) {
            throw new BizException(ResponseCodeEnum.EMAIL_VERIFY_SCENE_INVALID);
        }
        String subject = String.valueOf(user.getId());
        String targetEmail;
        if (purpose == EmailVerificationPurpose.CLEAR) {
            // 清除时验证码发往当前已绑定地址，不接受客户端指定的邮箱。
            targetEmail = EmailUtil.normalize(user.getEmail());
            if (targetEmail == null) {
                throw new BizException(ResponseCodeEnum.EMAIL_NOT_BOUND);
            }
        } else {
            targetEmail = EmailUtil.normalize(reqVO.getEmail());
            if (!EmailUtil.isValid(targetEmail)) {
                throw new BizException(ResponseCodeEnum.EMAIL_FORMAT_INVALID);
            }
            if (targetEmail.equals(EmailUtil.normalize(user.getEmail()))) {
                throw new BizException(ResponseCodeEnum.EMAIL_ALREADY_BOUND);
            }
            UserDO occupied = userMapper.selectAnyByEmail(targetEmail);
            if (occupied != null && !occupied.getId().equals(user.getId())) {
                throw new BizException(ResponseCodeEnum.EMAIL_ALREADY_BOUND);
            }
        }

        emailVerificationCodeService.reserveSend(purpose, subject, targetEmail);
        String code = emailVerificationCodeService.generateCode();
        try {
            emailVerificationMailer.sendVerificationCode(targetEmail, code, purpose);
        } catch (BizException e) {
            // 发送失败不能留下可被误用的验证码。
            emailVerificationCodeService.discardCode(purpose, subject, targetEmail);
            throw e;
        }
        // 只有邮件真正发出后才落库验证码摘要。
        emailVerificationCodeService.storeCode(purpose, subject, targetEmail, code);
        return Response.success();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Response<UserProfileVO> bindEmail(BindEmailReqVO reqVO) {
        UserDO user = getCurrentUser();
        String email = EmailUtil.normalize(reqVO.getEmail());
        if (!EmailUtil.isValid(email)) {
            throw new BizException(ResponseCodeEnum.EMAIL_FORMAT_INVALID);
        }
        if (email.equals(EmailUtil.normalize(user.getEmail()))) {
            throw new BizException(ResponseCodeEnum.EMAIL_ALREADY_BOUND);
        }
        UserDO occupied = userMapper.selectAnyByEmail(email);
        if (occupied != null && !occupied.getId().equals(user.getId())) {
            throw new BizException(ResponseCodeEnum.EMAIL_ALREADY_BOUND);
        }
        // 先校验并一次性消费验证码，再写库：验证码错误、过期或已使用时不得写入邮箱。
        emailVerificationCodeService.verifyAndConsume(
                EmailVerificationPurpose.BIND, String.valueOf(user.getId()), email, reqVO.getCode());
        try {
            userMapper.updateEmailById(user.getId(), email);
        } catch (DataIntegrityViolationException e) {
            // 并发绑定同一邮箱时由唯一索引兜底。
            throw new BizException(ResponseCodeEnum.EMAIL_ALREADY_BOUND);
        }
        return Response.success(toProfile(reloadCurrentUser(user.getId())));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Response<UserProfileVO> clearEmail(ClearEmailReqVO reqVO) {
        UserDO user = getCurrentUser();
        String currentEmail = EmailUtil.normalize(user.getEmail());
        if (currentEmail == null) {
            throw new BizException(ResponseCodeEnum.EMAIL_NOT_BOUND);
        }
        // 清除邮箱同样必须验证，不能静默绕过。
        emailVerificationCodeService.verifyAndConsume(
                EmailVerificationPurpose.CLEAR, String.valueOf(user.getId()), currentEmail, reqVO.getCode());
        userMapper.updateEmailById(user.getId(), null);
        return Response.success(toProfile(reloadCurrentUser(user.getId())));
    }

    private UserDO reloadCurrentUser(Long userId) {
        UserDO user = userMapper.selectActiveById(userId);
        if (user == null || Boolean.TRUE.equals(user.getIsDeleted())) {
            throw new BizException(ResponseCodeEnum.USER_NOT_EXIST);
        }
        return user;
    }

    private UserDO getCurrentUser() {
        UserDO user = userMapper.selectActiveById(StpUtil.getLoginIdAsLong());
        if (user == null || Boolean.TRUE.equals(user.getIsDeleted())) {
            throw new BizException(ResponseCodeEnum.USER_NOT_EXIST);
        }
        return user;
    }

    private void validateAvatar(MultipartFile file) {
        String originalFilename = file == null ? null : file.getOriginalFilename();
        int suffixIndex = originalFilename == null ? -1 : originalFilename.lastIndexOf('.');
        String suffix = suffixIndex < 0 ? "" : originalFilename.substring(suffixIndex).toLowerCase(Locale.ROOT);
        if (file == null || file.isEmpty() || file.getSize() > MAX_AVATAR_SIZE
                || !ALLOWED_IMAGE_TYPES.contains(file.getContentType())
                || StrUtil.isBlank(originalFilename) || !ALLOWED_IMAGE_SUFFIXES.contains(suffix)) {
            throw new BizException(ResponseCodeEnum.AVATAR_FORMAT_INVALID);
        }
    }

    private UserProfileVO toProfile(UserDO user) {
        return UserProfileVO.builder()
                .amourId(user.getAmourId())
                .username(user.getUsername())
                .displayName(StrUtil.blankToDefault(user.getDisplayName(), "恋人"))
                .avatar(StrUtil.blankToDefault(user.getAvatar(), ""))
                .passwordSet(StrUtil.isNotBlank(user.getPassword()))
                .email(EmailUtil.normalize(user.getEmail()))
                .usernameChangeAvailableAt(user.getUsernameUpdateTime() == null
                        ? null : user.getUsernameUpdateTime().plusDays(USERNAME_CHANGE_COOLDOWN_DAYS))
                .permissions(FrontendPermissionConstants.QUERY_PERMISSIONS)
                .platformAdmin(Boolean.TRUE.equals(user.getIsPlatformAdmin()))
                .build();
    }
}
