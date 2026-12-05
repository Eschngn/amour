package com.chengliuxiang.amour.admin.notify;

import com.chengliuxiang.amour.common.domain.dos.CoupleSpaceDO;
import com.chengliuxiang.amour.common.domain.dos.PlatformConfigDO;
import com.chengliuxiang.amour.common.domain.dos.SpaceReviewItemDO;
import com.chengliuxiang.amour.common.domain.dos.SpaceReviewSubmissionDO;
import com.chengliuxiang.amour.common.domain.mapper.CoupleSpaceMapper;
import com.chengliuxiang.amour.common.domain.mapper.PlatformConfigMapper;
import com.chengliuxiang.amour.common.domain.mapper.SpaceReviewItemMapper;
import com.chengliuxiang.amour.common.domain.mapper.SpaceReviewSubmissionMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.util.HtmlUtils;

import javax.annotation.PostConstruct;
import javax.annotation.Resource;
import javax.mail.internet.InternetAddress;
import javax.mail.internet.MimeMessage;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 空间审核提交邮件提醒。
 *
 * <p>用户每次提交公开申请或修改公开内容后立即发送一封邮件，
 * 不再依赖定时任务轮询。</p>
 */
@Component
@Slf4j
public class SpaceReviewNotifier {

    /** 管理控制台「审核待办提醒邮箱」使用的平台配置键。 */
    public static final String RECIPIENT_CONFIG_KEY = "admin_review_notify_email";

    private static final DateTimeFormatter TIME_FORMATTER =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");

    @Resource
    private JavaMailSender mailSender;

    @Resource
    private PlatformConfigMapper platformConfigMapper;

    @Resource
    private SpaceReviewSubmissionMapper submissionMapper;

    @Resource
    private SpaceReviewItemMapper itemMapper;

    @Resource
    private CoupleSpaceMapper coupleSpaceMapper;

    @Value("${spring.mail.username:}")
    private String sender;

    @Value("${spring.mail.password:}")
    private String senderPassword;

    @Value("${amour.admin-review-notify.enabled:true}")
    private boolean enabled;

    @Value("${amour.admin-review-notify.from-name:恋语间管理后台}")
    private String fromName;

    @Value("${amour.admin-review-notify.console-url:http://localhost:5173/admin/space-review}")
    private String consoleUrl;

    @PostConstruct
    public void checkConfiguration() {
        if (!enabled) {
            log.info("空间审核邮件提醒已关闭（amour.admin-review-notify.enabled=false）");
            return;
        }
        if (!StringUtils.hasText(sender) || !StringUtils.hasText(senderPassword)) {
            log.warn("空间审核邮件提醒未启用：请配置环境变量 MAIL_USERNAME 和 MAIL_PASSWORD"
                    + "（163 邮箱客户端授权码），并在管理控制台填写收件邮箱");
        }
    }

    /**
     * 发送一次审核提交提醒。邮件发送失败只记录日志，不影响用户提交结果。
     */
    public void sendSubmittedNotification(Long spaceId, Long submissionId) {
        if (!enabled || spaceId == null || submissionId == null) {
            return;
        }
        if (!StringUtils.hasText(sender) || !StringUtils.hasText(senderPassword)) {
            log.debug("审核提醒未发送：未配置发件邮箱或 163 客户端授权码");
            return;
        }
        List<String> recipients = parseRecipients(readRecipientValue());
        if (recipients.isEmpty()) {
            log.debug("审核提醒未发送：管理控制台尚未配置有效的提醒邮箱");
            return;
        }

        SpaceReviewSubmissionDO submission =
                submissionMapper.selectByIdAndSpaceId(submissionId, spaceId);
        if (submission == null
                || !"PENDING".equals(submission.getStatus())) {
            return;
        }
        long pendingItemCount = countPendingItems(submissionId);
        if (pendingItemCount == 0) {
            return;
        }
        CoupleSpaceDO space = coupleSpaceMapper.selectById(spaceId);
        long totalPendingSpaces = submissionMapper.countPendingSpaces();

        try {
            MimeMessage message = mailSender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, false, "UTF-8");
            helper.setFrom(new InternetAddress(sender, fromName, "UTF-8"));
            helper.setTo(recipients.toArray(new String[0]));
            helper.setSubject("【恋语间】" + spaceTitle(space, spaceId) + " 提交了空间审核");
            helper.setText(buildHtml(space, spaceId, submission, pendingItemCount,
                    totalPendingSpaces), true);
            mailSender.send(message);
            log.info("已发送空间审核提交提醒，spaceId: {}, submissionId: {}, 待审核项: {}",
                    spaceId, submissionId, pendingItemCount);
        } catch (Exception exception) {
            log.warn("空间审核提交提醒发送失败，spaceId: {}, submissionId: {}",
                    spaceId, submissionId, exception);
        }
    }

    private long countPendingItems(Long submissionId) {
        long count = 0L;
        for (SpaceReviewItemDO item : itemMapper.selectBySubmissionId(submissionId)) {
            if (item != null && "PENDING".equals(item.getItemStatus())) {
                count++;
            }
        }
        return count;
    }

    private String buildHtml(CoupleSpaceDO space, Long spaceId,
                             SpaceReviewSubmissionDO submission,
                             long pendingItemCount, long totalPendingSpaces) {
        String spaceName = HtmlUtils.htmlEscape(spaceTitle(space, spaceId));
        String spaceCode = space == null || !StringUtils.hasText(space.getSpaceCode())
                ? "-"
                : space.getSpaceCode();
        String reviewType = reviewTypeText(submission.getReviewType());

        return "<div style=\"margin:0;background:#f8fafc;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;\">"
                + "<div style=\"max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;\">"
                + "<div style=\"padding:20px 24px;background:#fff1f2;border-bottom:1px solid #fecdd3;\">"
                + "<p style=\"margin:0;font-size:12px;font-weight:600;letter-spacing:0.08em;color:#be123c;\">空间审核提交</p>"
                + "<h1 style=\"margin:8px 0 0;font-size:20px;line-height:1.4;color:#1f2937;\">"
                + spaceName + " 提交了空间审核</h1>"
                + "<p style=\"margin:8px 0 0;font-size:13px;color:#64748b;\">"
                + "当前共有 " + totalPendingSpaces + " 个空间等待审核。</p>"
                + "</div>"
                + "<div style=\"padding:20px 24px;\">"
                + "<table style=\"width:100%;border-collapse:collapse;font-size:13px;color:#475569;\">"
                + "<tbody>"
                + row("空间名称", spaceName)
                + row("空间编号", HtmlUtils.htmlEscape(spaceCode))
                + row("审核类型", reviewType)
                + row("待审核项", pendingItemCount + " 项")
                + row("提交时间", formatTime(submission.getCreateTime()))
                + "</tbody></table>"
                + "<div style=\"margin-top:20px;\">"
                + "<a href=\"" + HtmlUtils.htmlEscape(consoleUrl) + "\" "
                + "style=\"display:inline-block;padding:10px 18px;border-radius:10px;background:#e11d48;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;\">"
                + "进入空间审核</a>"
                + "</div>"
                + "<p style=\"margin:16px 0 0;font-size:12px;line-height:1.6;color:#94a3b8;\">"
                + "本邮件在用户提交空间审核后立即发送，无需回复。</p>"
                + "</div></div></div>";
    }

    private String row(String label, String value) {
        return "<tr>"
                + "<td style=\"width:96px;padding:9px 0;border-bottom:1px solid #f1f5f9;color:#94a3b8;\">"
                + label + "</td>"
                + "<td style=\"padding:9px 0;border-bottom:1px solid #f1f5f9;color:#1f2937;font-weight:500;\">"
                + value + "</td>"
                + "</tr>";
    }

    private String spaceTitle(CoupleSpaceDO space, Long spaceId) {
        if (space == null || !StringUtils.hasText(space.getSpaceName())) {
            return "空间 #" + spaceId;
        }
        return space.getSpaceName();
    }

    private String reviewTypeText(String reviewType) {
        if ("FIRST_PUBLISH".equals(reviewType)) {
            return "首次公开";
        }
        if ("CONTENT_UPDATE".equals(reviewType)) {
            return "公开内容修改";
        }
        if ("REPUBLISH".equals(reviewType)) {
            return "重新公开";
        }
        return reviewType == null ? "-" : reviewType;
    }

    private String formatTime(LocalDateTime time) {
        return time == null ? "-" : time.format(TIME_FORMATTER);
    }

    private String readRecipientValue() {
        PlatformConfigDO config = platformConfigMapper.selectByConfigKey(RECIPIENT_CONFIG_KEY);
        return config == null ? "" : config.getConfigValue();
    }

    /**
     * 收件人支持英文/中文逗号、分号或空白分隔；无效地址直接忽略，避免整封邮件发送失败。
     */
    private List<String> parseRecipients(String rawValue) {
        if (!StringUtils.hasText(rawValue)) {
            return Collections.emptyList();
        }
        List<String> recipients = new ArrayList<>();
        for (String part : rawValue.split("[,;，；\\s]+")) {
            String email = part.trim();
            if (!email.isEmpty() && isValidEmail(email)) {
                recipients.add(email);
            }
        }
        return recipients;
    }

    private boolean isValidEmail(String email) {
        try {
            InternetAddress address = new InternetAddress(email);
            address.validate();
            return true;
        } catch (Exception exception) {
            return false;
        }
    }
}
