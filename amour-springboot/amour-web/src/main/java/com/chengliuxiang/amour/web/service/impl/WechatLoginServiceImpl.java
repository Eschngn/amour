package com.chengliuxiang.amour.web.service.impl;

import cn.dev33.satoken.stp.SaTokenInfo;
import cn.dev33.satoken.stp.StpUtil;
import cn.hutool.core.util.RandomUtil;
import cn.hutool.core.util.StrUtil;
import cn.hutool.crypto.digest.DigestUtil;
import com.chengliuxiang.amour.common.constant.FrontendPermissionConstants;
import com.chengliuxiang.amour.common.domain.dos.PlatformConfigDO;
import com.chengliuxiang.amour.common.domain.dos.UserDO;
import com.chengliuxiang.amour.common.domain.mapper.PlatformConfigMapper;
import com.chengliuxiang.amour.common.domain.mapper.UserMapper;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.exception.BizException;
import com.chengliuxiang.amour.common.utils.AmourIdUtil;
import com.chengliuxiang.amour.common.utils.Response;
import com.chengliuxiang.amour.web.client.WechatAuthClient;
import com.chengliuxiang.amour.web.model.vo.login.WechatLoginReqVO;
import com.chengliuxiang.amour.web.model.vo.login.WechatLoginRespVO;
import com.chengliuxiang.amour.web.model.wechat.WechatCode2SessionResponse;
import com.chengliuxiang.amour.web.service.WechatLoginService;
import com.chengliuxiang.amour.web.utils.SafeImageUrlValidator;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

import javax.annotation.Resource;
import java.time.LocalDateTime;

@Service
@Slf4j
public class WechatLoginServiceImpl implements WechatLoginService {

    /** 新注册微信用户的默认昵称前缀 */
    private static final String DEFAULT_DISPLAY_NAME_PREFIX = "微信用户";

    /** 注册初始化时使用的随机字符集：小写字母和数字 */
    private static final String RANDOM_NAME_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

    /** 用户名前缀 */
    private static final String WECHAT_USERNAME_PREFIX = "wx_";

    /** 用户名和昵称中随机后缀的长度 */
    private static final int RANDOM_SUFFIX_LENGTH = 6;

    /** 平台配置中「新注册用户默认头像」的配置键，语义与前台默认图配置保持一致 */
    private static final String DEFAULT_AVATAR_CONFIG_KEY = "default_avatar";

    /** 平台配置图片地址的最大长度，与前台默认图配置的校验保持一致 */
    private static final int DEFAULT_AVATAR_MAX_LENGTH = 500;

    /** 恋语 ID 或用户名冲突时的最大重试次数 */
    private static final int CREATE_USER_MAX_RETRIES = 5;

    @Resource
    private WechatAuthClient wechatAuthClient;

    @Resource
    private UserMapper userMapper;

    @Resource
    private PlatformConfigMapper platformConfigMapper;

    @Override
    public Response<WechatLoginRespVO> login(WechatLoginReqVO reqVO) {
        String code = reqVO == null ? null : reqVO.getCode();
        if (StrUtil.isBlank(code)) {
            throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID);
        }

        WechatCode2SessionResponse wechatSession = wechatAuthClient.code2Session(code.trim());
        UserDO user = findOrCreateUser(wechatSession.getOpenid());

        StpUtil.login(user.getId());
        SaTokenInfo tokenInfo = StpUtil.getTokenInfo();

        return Response.success(WechatLoginRespVO.builder()
                .token(tokenInfo.tokenValue)
                .amourId(user.getAmourId())
                .username(user.getUsername())
                .displayName(StrUtil.blankToDefault(user.getDisplayName(), DEFAULT_DISPLAY_NAME_PREFIX))
                .avatar(StrUtil.blankToDefault(user.getAvatar(), ""))
                .passwordSet(StrUtil.isNotBlank(user.getPassword()))
                .permissions(FrontendPermissionConstants.QUERY_PERMISSIONS)
                .platformAdmin(Boolean.TRUE.equals(user.getIsPlatformAdmin()))
                .build());
    }

    private UserDO findOrCreateUser(String openid) {
        UserDO user = userMapper.selectByWechatOpenid(openid);
        if (user == null) {
            // 兼容旧数据：历史微信用户只有确定性用户名，未写入 openid，登录时补齐。
            String legacyUsername = buildLegacyUsername(openid);
            user = userMapper.selectByUsername(legacyUsername);
            if (user != null) {
                user.setWechatOpenid(openid);
                user.setUpdateTime(LocalDateTime.now());
                try {
                    userMapper.save(user);
                } catch (DataIntegrityViolationException e) {
                    log.warn("微信用户 {} 补齐 openid 失败，可能已被其他账号占用", user.getId());
                    throw new BizException(ResponseCodeEnum.WECHAT_LOGIN_FAILED);
                }
            }
        }
        if (user == null) {
            user = createWechatUser(openid);
        }
        if (Boolean.TRUE.equals(user.getIsDeleted())) {
            throw new BizException(ResponseCodeEnum.USER_NOT_EXIST);
        }
        return user;
    }

    /**
     * 创建微信用户，用户名或恋语 ID 冲突时重新生成并重试。
     */
    private UserDO createWechatUser(String openid) {
        // 默认头像取自平台配置，未配置或配置非法时留空，由前端展示占位。
        String defaultAvatar = loadDefaultAvatar();
        for (int attempt = 0; attempt < CREATE_USER_MAX_RETRIES; attempt++) {
            String username = WECHAT_USERNAME_PREFIX + randomSuffix();
            if (userMapper.selectAnyByUsername(username) != null) {
                continue;
            }
            String amourId = AmourIdUtil.generate();
            if (userMapper.selectByAmourId(amourId) != null) {
                continue;
            }
            UserDO user = UserDO.builder()
                    .amourId(amourId)
                    .username(username)
                    // 微信注册用户默认没有密码，微信登录不依赖密码。
                    .password(null)
                    .displayName(DEFAULT_DISPLAY_NAME_PREFIX + randomSuffix())
                    .avatar(defaultAvatar)
                    .wechatOpenid(openid)
                    .createTime(LocalDateTime.now())
                    .updateTime(LocalDateTime.now())
                    .isDeleted(false)
                    .isPlatformAdmin(false)
                    .build();
            try {
                userMapper.insert(user);
                return user;
            } catch (DataIntegrityViolationException e) {
                // 并发首次登录时，另一请求可能已经创建了相同的 openid。
                UserDO existing = userMapper.selectByWechatOpenid(openid);
                if (existing != null) {
                    return existing;
                }
                log.warn("创建微信用户冲突，重试第 {} 次", attempt + 1);
            }
        }
        throw new BizException(ResponseCodeEnum.WECHAT_LOGIN_FAILED);
    }

    /**
     * 读取平台配置的「新注册用户默认头像」；空值、超长或非法图片地址一律视为未配置。
     *
     * <p>未配置时返回空串，由前端展示首字母 / 占位图形，避免把非法值写入 user.avatar。</p>
     *
     * <p>默认头像属非关键装饰数据：配置表缺失等读取异常只记录 WARN 并降级为空串，
     * 不影响微信首登注册主流程。</p>
     */
    private String loadDefaultAvatar() {
        try {
            PlatformConfigDO config = platformConfigMapper.selectByConfigKey(DEFAULT_AVATAR_CONFIG_KEY);
            if (config == null) {
                return "";
            }
            String value = StrUtil.trimToEmpty(config.getConfigValue());
            if (value.isEmpty()) {
                // 空串等价于运维未配置默认头像，属合法状态，不打 WARN。
                log.debug("平台默认头像未配置，新用户头像留空");
                return "";
            }
            if (value.length() > DEFAULT_AVATAR_MAX_LENGTH || !SafeImageUrlValidator.isValid(value)) {
                log.warn("平台默认头像配置非法，按未配置处理，configValue 长度 {}", value.length());
                return "";
            }
            return value;
        } catch (RuntimeException e) {
            log.warn("读取平台默认头像配置失败，按未配置处理", e);
            return "";
        }
    }

    private String randomSuffix() {
        return RandomUtil.randomString(RANDOM_NAME_CHARS, RANDOM_SUFFIX_LENGTH);
    }

    private String buildLegacyUsername(String openid) {
        return WECHAT_USERNAME_PREFIX + DigestUtil.sha256Hex(openid).substring(0, RANDOM_SUFFIX_LENGTH);
    }
}
