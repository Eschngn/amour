package com.chengliuxiang.amour.common.notify;

import com.chengliuxiang.amour.common.enums.EmailVerificationPurpose;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.exception.BizException;
import com.chengliuxiang.amour.common.utils.LogSensitiveMasker;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.util.HtmlUtils;

import javax.annotation.Resource;
import javax.mail.internet.InternetAddress;
import javax.mail.internet.MimeMessage;

/**
 * 邮箱验证码邮件发送。
 *
 * <p>复用现有 JavaMailSender 与 SMTP 配置。发送失败一律抛出业务异常，
 * 调用方不得继续保存验证码，也不得向用户报告「已发送」。</p>
 *
 * <p>日志中不记录收件邮箱与验证码：异常消息里的收件地址统一走 {@link LogSensitiveMasker} 脱敏。</p>
 */
@Component
@Slf4j
public class EmailVerificationMailer {

    /**
     * JavaMailSender 通过 ObjectProvider 注入：未配置 spring.mail.host 的精简上下文
     * （例如只加载部分 Bean 的集成测试）不会因缺少该 Bean 而启动失败，而是按「邮件不可用」处理。
     */
    @Resource
    private ObjectProvider<JavaMailSender> mailSenderProvider;

    @Value("${spring.mail.username:}")
    private String sender;

    @Value("${spring.mail.password:}")
    private String senderPassword;

    @Value("${amour.email-verification.from-name:恋语间}")
    private String fromName;

    @Value("${amour.email-verification.code-ttl-minutes:10}")
    private long codeTtlMinutes;

    /**
     * 发送验证码邮件。
     *
     * @param email   已规范化的收件邮箱
     * @param code    验证码明文，只用于拼装邮件正文
     * @param purpose 验证码用途，决定邮件里的场景说明
     * @throws BizException 邮件未配置或发送失败
     */
    public void sendVerificationCode(String email, String code, EmailVerificationPurpose purpose) {
        JavaMailSender mailSender = mailSenderProvider.getIfAvailable();
        if (mailSender == null) {
            log.warn("邮箱验证码未发送：未配置邮件服务（spring.mail.host）");
            throw new BizException(ResponseCodeEnum.EMAIL_SEND_FAILED);
        }
        if (!StringUtils.hasText(sender) || !StringUtils.hasText(senderPassword)) {
            log.warn("邮箱验证码未发送：未配置发件邮箱或客户端授权码（MAIL_USERNAME / MAIL_PASSWORD）");
            throw new BizException(ResponseCodeEnum.EMAIL_SEND_FAILED);
        }
        try {
            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
            helper.setFrom(new InternetAddress(sender, fromName, "UTF-8"));
            helper.setTo(email);
            helper.setSubject("【恋语间】邮箱验证码");
            helper.setText(buildHtml(code, purpose), true);
            mailSender.send(message);
        } catch (Exception exception) {
            // 只记录用途与脱敏后的异常信息，不打印验证码，也不打印完整收件邮箱。
            log.warn("邮箱验证码发送失败，purpose: {}, 异常: {}, 原因: {}", purpose,
                    exception.getClass().getName(), LogSensitiveMasker.mask(exception.getMessage()));
            throw new BizException(ResponseCodeEnum.EMAIL_SEND_FAILED);
        }
    }

    private String buildHtml(String code, EmailVerificationPurpose purpose) {
        return "<div style=\"margin:0;background:#f8fafc;padding:24px;"
                + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;\">"
                + "<div style=\"max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;"
                + "border-radius:16px;overflow:hidden;\">"
                + "<div style=\"padding:20px 24px;background:#fff1f2;border-bottom:1px solid #fecdd3;\">"
                + "<p style=\"margin:0;font-size:12px;font-weight:600;letter-spacing:0.08em;color:#be123c;\">"
                + "邮箱验证</p>"
                + "<h1 style=\"margin:8px 0 0;font-size:20px;line-height:1.4;color:#1f2937;\">"
                + HtmlUtils.htmlEscape(sceneTitle(purpose)) + "</h1>"
                + "</div>"
                + "<div style=\"padding:20px 24px;\">"
                + "<p style=\"margin:0;font-size:13px;color:#475569;\">你的验证码是：</p>"
                + "<p style=\"margin:12px 0 0;font-size:28px;font-weight:700;letter-spacing:0.2em;color:#1f2937;\">"
                + HtmlUtils.htmlEscape(code) + "</p>"
                + "<p style=\"margin:16px 0 0;font-size:12px;line-height:1.6;color:#94a3b8;\">"
                + "验证码 " + codeTtlMinutes + " 分钟内有效，只能使用一次。"
                + "如果这不是你本人的操作，请忽略这封邮件。</p>"
                + "</div></div></div>";
    }

    private String sceneTitle(EmailVerificationPurpose purpose) {
        switch (purpose) {
            case LOGIN:
                return "正在使用邮箱验证码登录";
            case BIND:
                return "正在绑定新的邮箱";
            case CLEAR:
                return "正在清除已绑定的邮箱";
            default:
                return "邮箱验证码";
        }
    }
}
