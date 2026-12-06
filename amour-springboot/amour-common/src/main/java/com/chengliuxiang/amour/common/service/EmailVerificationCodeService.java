package com.chengliuxiang.amour.common.service;

import com.chengliuxiang.amour.common.enums.EmailVerificationPurpose;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.exception.BizException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 邮箱验证码的进程内存实现。
 *
 * <p>与 {@link LoginCryptoService} 的一次性登录挑战一致：验证码只保存在当前应用进程内存中，
 * 不引入 Redis，因此仅对单实例部署有效，多实例部署需要各实例共享同一份验证码存储。</p>
 *
 * <p>安全约束：</p>
 * <ul>
 *   <li>验证码按「用途 + 归属主体 + 规范化邮箱」绑定，不能跨用途、跨用户、跨邮箱复用；</li>
 *   <li>内存中只保存验证码的 SHA-256 摘要，不保存明文，避免被日志或堆快照带出；</li>
 *   <li>校验与失效在同一个 {@code ConcurrentHashMap#compute} 中完成，校验通过即删除，
 *       保证一次性消费，并避免与发送动作并发时错误复用旧验证码；</li>
 *   <li>限制校验失败次数、单邮箱发送频率与短期发送总量。</li>
 * </ul>
 */
@Service
@Slf4j
public class EmailVerificationCodeService {

    /** 验证码有效期：10 分钟。 */
    public static final long CODE_TTL_SECONDS = 600L;
    /** 同一「用途 + 主体 + 邮箱」的重发冷却：60 秒。 */
    public static final long RESEND_COOLDOWN_SECONDS = 60L;
    /** 单个验证码最多允许的校验失败次数，超过即作废。 */
    public static final int MAX_VERIFY_ATTEMPTS = 5;
    /** 单个邮箱一小时内的发送上限。 */
    public static final int MAX_SENDS_PER_EMAIL_PER_HOUR = 10;
    /** 全局一分钟内的发送总量上限，避免被当作邮件炸弹。 */
    public static final int MAX_SENDS_PER_MINUTE = 30;
    /** 验证码位数。 */
    public static final int CODE_LENGTH = 6;
    /** 未登录场景（邮箱验证码登录）的归属主体占位值。 */
    public static final String ANONYMOUS_SUBJECT = "ANONYMOUS";

    private static final long CODE_TTL_MILLIS = CODE_TTL_SECONDS * 1000L;
    private static final long RESEND_COOLDOWN_MILLIS = RESEND_COOLDOWN_SECONDS * 1000L;
    private static final long ONE_HOUR_MILLIS = 3600L * 1000L;
    private static final long ONE_MINUTE_MILLIS = 60L * 1000L;
    private static final String GLOBAL_SEND_KEY = "GLOBAL";
    private static final int MAX_TRACKED_EMAILS = 50_000;

    private final SecureRandom secureRandom = new SecureRandom();

    /** 时间来源。默认系统时钟，测试可替换为固定时钟以验证过期行为。 */
    private Clock clock = Clock.systemUTC();

    /** 验证码条目：key 为「用途|主体|邮箱」。 */
    private final Map<String, CodeEntry> codes = new ConcurrentHashMap<>();
    /** 上次发送时间：用于重发冷却。 */
    private final Map<String, Long> lastSentAt = new ConcurrentHashMap<>();
    /** 单邮箱一小时内的发送次数。 */
    private final Map<String, SendCounter> emailSendCounters = new ConcurrentHashMap<>();
    /** 全局一分钟内的发送次数。 */
    private final Map<String, SendCounter> globalSendCounters = new ConcurrentHashMap<>();

    /**
     * 占用一次发送名额：检查重发冷却、单邮箱频率与全局短期总量，并记录本次发送。
     *
     * <p>必须在真正发信之前调用。发送失败时名额不退还，避免 SMTP 异常时被反复重试打满。</p>
     *
     * @param purpose   验证码用途
     * @param subject   归属主体：已登录操作为用户 ID，邮箱登录为 {@link #ANONYMOUS_SUBJECT}
     * @param email     已规范化的邮箱
     */
    public void reserveSend(EmailVerificationPurpose purpose, String subject, String email) {
        purgeExpired();
        String key = buildKey(purpose, subject, email);
        long now = now();

        AtomicBoolean coolingDown = new AtomicBoolean(false);
        lastSentAt.compute(key, (ignored, previous) -> {
            if (previous != null && now - previous < RESEND_COOLDOWN_MILLIS) {
                coolingDown.set(true);
                return previous;
            }
            return now;
        });
        if (coolingDown.get()) {
            throw new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_SEND_TOO_FREQUENT);
        }

        if (increment(emailSendCounters, email, now, ONE_HOUR_MILLIS) > MAX_SENDS_PER_EMAIL_PER_HOUR) {
            throw new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_SEND_TOO_FREQUENT);
        }
        if (increment(globalSendCounters, GLOBAL_SEND_KEY, now, ONE_MINUTE_MILLIS) > MAX_SENDS_PER_MINUTE) {
            throw new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_SEND_TOO_FREQUENT);
        }
    }

    /**
     * 生成一个新的验证码明文。返回值只用于拼装邮件内容，不得写入日志或接口响应。
     */
    public String generateCode() {
        StringBuilder builder = new StringBuilder(CODE_LENGTH);
        for (int index = 0; index < CODE_LENGTH; index++) {
            builder.append(secureRandom.nextInt(10));
        }
        return builder.toString();
    }

    /**
     * 保存验证码摘要。同一「用途 + 主体 + 邮箱」下旧验证码会被覆盖，旧码立即失效。
     *
     * <p>必须在邮件发送成功之后调用：发送失败时不得留下可被误用的验证码。</p>
     */
    public void storeCode(EmailVerificationPurpose purpose, String subject, String email, String code) {
        purgeExpired();
        codes.put(buildKey(purpose, subject, email),
                new CodeEntry(hash(code), now() + CODE_TTL_MILLIS));
    }

    /**
     * 作废指定「用途 + 主体 + 邮箱」下的验证码。邮件发送失败时调用。
     */
    public void discardCode(EmailVerificationPurpose purpose, String subject, String email) {
        codes.remove(buildKey(purpose, subject, email));
    }

    /**
     * 校验并一次性消费验证码。
     *
     * <p>校验通过时条目立即删除；验证码不存在、已过期、已使用或内容不匹配都按业务错误处理，
     * 错误次数累计到上限后该验证码作废。</p>
     *
     * @throws BizException 验证码不正确、已失效或错误次数过多
     */
    public void verifyAndConsume(EmailVerificationPurpose purpose, String subject, String email, String code) {
        if (code == null || code.trim().isEmpty()) {
            throw new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_INVALID);
        }
        String key = buildKey(purpose, subject, email);
        AtomicReference<BizException> failure = new AtomicReference<>();
        codes.compute(key, (ignored, entry) -> {
            long now = now();
            if (entry == null || entry.expireAt <= now) {
                failure.set(new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_INVALID));
                return null;
            }
            if (!entry.matches(hash(code.trim()))) {
                int attempts = entry.attempts + 1;
                if (attempts >= MAX_VERIFY_ATTEMPTS) {
                    failure.set(new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_TOO_MANY_ATTEMPTS));
                    return null;
                }
                entry.attempts = attempts;
                failure.set(new BizException(ResponseCodeEnum.EMAIL_VERIFY_CODE_INVALID));
                return entry;
            }
            // 校验通过：返回 null 即删除条目，保证一次使用后立即失效。
            return null;
        });
        BizException exception = failure.get();
        if (exception != null) {
            throw exception;
        }
    }

    private String buildKey(EmailVerificationPurpose purpose, String subject, String email) {
        return purpose.name() + '|' + subject + '|' + email;
    }

    private long now() {
        return clock.millis();
    }

    /**
     * 替换时间来源，仅供测试验证过期行为。
     */
    void setClock(Clock clock) {
        this.clock = clock;
    }

    private int increment(Map<String, SendCounter> counters, String key, long now, long windowMillis) {
        SendCounter counter = counters.get(key);
        if (counter == null) {
            SendCounter created = new SendCounter(now, windowMillis);
            SendCounter existing = counters.putIfAbsent(key, created);
            counter = existing == null ? created : existing;
        }
        return counter.increment(now, windowMillis);
    }

    private void purgeExpired() {
        long now = now();
        codes.entrySet().removeIf(entry -> entry.getValue().expireAt <= now);
        lastSentAt.entrySet().removeIf(entry -> now - entry.getValue() > RESEND_COOLDOWN_MILLIS);
        emailSendCounters.entrySet().removeIf(entry -> entry.getValue().isExpired(now));
        globalSendCounters.entrySet().removeIf(entry -> entry.getValue().isExpired(now));
        // 兜底：极端情况下邮箱维度的计数缓存不应无限增长。
        if (emailSendCounters.size() > MAX_TRACKED_EMAILS) {
            Iterator<Map.Entry<String, SendCounter>> iterator = emailSendCounters.entrySet().iterator();
            while (iterator.hasNext() && emailSendCounters.size() > MAX_TRACKED_EMAILS) {
                iterator.next();
                iterator.remove();
            }
        }
    }

    private String hash(String code) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] bytes = digest.digest(code.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder(bytes.length * 2);
            for (byte value : bytes) {
                builder.append(Character.forDigit((value >> 4) & 0xF, 16));
                builder.append(Character.forDigit(value & 0xF, 16));
            }
            return builder.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("当前运行环境不支持 SHA-256", e);
        }
    }

    /**
     * 验证码条目。只保存摘要，不保存明文，因此 toString 不会泄露验证码。
     */
    private static final class CodeEntry {

        private final String codeHash;
        private final long expireAt;
        private int attempts;

        private CodeEntry(String codeHash, long expireAt) {
            this.codeHash = codeHash;
            this.expireAt = expireAt;
        }

        private boolean matches(String candidateHash) {
            return MessageDigest.isEqual(
                    codeHash.getBytes(StandardCharsets.UTF_8),
                    candidateHash.getBytes(StandardCharsets.UTF_8));
        }

        @Override
        public String toString() {
            return "CodeEntry(expireAt=" + expireAt + ", attempts=" + attempts + ")";
        }
    }

    /**
     * 固定时间窗口内的发送计数。
     */
    private static final class SendCounter {

        private final AtomicInteger count = new AtomicInteger();
        private volatile long windowStart;

        private SendCounter(long now, long windowMillis) {
            this.windowStart = now - (now % windowMillis);
        }

        private synchronized int increment(long now, long windowMillis) {
            long currentWindowStart = now - (now % windowMillis);
            if (currentWindowStart != windowStart) {
                windowStart = currentWindowStart;
                count.set(0);
            }
            return count.incrementAndGet();
        }

        private boolean isExpired(long now) {
            return now - windowStart > ONE_HOUR_MILLIS;
        }
    }
}
