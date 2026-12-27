package com.chengliuxiang.amour.common.service;

import cn.hutool.core.util.StrUtil;
import com.chengliuxiang.amour.common.constant.FrontendSiteConfigConstants;
import com.chengliuxiang.amour.common.domain.dos.PlatformConfigDO;
import com.chengliuxiang.amour.common.domain.mapper.PlatformConfigMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import javax.annotation.Resource;

/**
 * 恋爱广场开关服务：读取并缓存 platform_config 中的 {@code frontend.plaza_enabled}。
 *
 * <p>开关语义：配置值为 "0" 视为关闭，其余情况（"1"、配置行缺失、空值或非法值）
 * 一律视为开启，避免配置尚未初始化或写错值时误关整个广场。</p>
 *
 * <p>缓存策略：进程内 TTL 缓存 60 秒，避免公开接口每次请求都查库；
 * 过期后重新查库，查询异常时沿用上次缓存值并记录告警日志，
 * 绝不让数据库短暂抖动把开关误判为关闭。</p>
 *
 * <p>注意：缓存只在当前应用进程内有效，多实例部署时管理台保存后需要调用
 * {@link #invalidate()} 才能让本实例立即生效（其余实例最多延迟一个缓存周期）。</p>
 */
@Service
@Slf4j
public class PlazaSwitchService {

    /** 开关缓存有效期：60 秒。 */
    public static final long PLAZA_SWITCH_CACHE_MS = 60_000L;

    /** 配置值中表示「关闭」的取值。 */
    private static final String VALUE_DISABLED = "0";

    @Resource
    private PlatformConfigMapper platformConfigMapper;

    /** 上次成功/失败加载的时间戳；0 表示尚未加载或已被主动失效。 */
    private volatile long lastLoadedAt = 0L;

    /** 上次加载得到的开关值；初始按默认开启处理。 */
    private volatile boolean cachedEnabled = true;

    /**
     * 查询恋爱广场是否开启。
     *
     * <p>命中未过期缓存时直接返回缓存值；缓存过期后重新读取 platform_config。
     * 查询异常时保持上次缓存值并记录告警，绝不让数据库抖动把开关误判。</p>
     *
     * @return true 表示广场开启，false 表示广场关闭
     */
    public boolean isPlazaEnabled() {
        long loadedAt = lastLoadedAt;
        if (isCacheValid(loadedAt, System.currentTimeMillis())) {
            return cachedEnabled;
        }
        synchronized (this) {
            long now = System.currentTimeMillis();
            loadedAt = lastLoadedAt;
            if (isCacheValid(loadedAt, now)) {
                return cachedEnabled;
            }
            try {
                boolean enabled = loadEnabledFromDatabase();
                cachedEnabled = enabled;
                lastLoadedAt = now;
                return enabled;
            } catch (Exception exception) {
                // 查询异常保留上次缓存值（未加载过时为默认开启），同时刷新时间戳避免故障期间反复打库。
                lastLoadedAt = now;
                log.warn("读取恋爱广场开关配置异常，沿用缓存值 enabled={}", cachedEnabled, exception);
                return cachedEnabled;
            }
        }
    }

    /**
     * 清空缓存时间戳，使下一次查询重新读取数据库。
     * 供管理台保存开关配置后调用，确保修改立即生效。
     */
    public void invalidate() {
        lastLoadedAt = 0L;
    }

    private boolean isCacheValid(long loadedAt, long now) {
        return loadedAt > 0L && now - loadedAt < PLAZA_SWITCH_CACHE_MS;
    }

    /**
     * 从 platform_config 读取开关值：仅 "0" 视为关闭，缺失行、空值或非法值均视为开启。
     */
    private boolean loadEnabledFromDatabase() {
        PlatformConfigDO config = platformConfigMapper.selectValueByKey(FrontendSiteConfigConstants.PLAZA_ENABLED);
        if (config == null) {
            return true;
        }
        return !VALUE_DISABLED.equals(StrUtil.trim(config.getConfigValue()));
    }
}
