package com.chengliuxiang.amour.admin.notify;

import com.chengliuxiang.amour.common.event.SpaceReviewSubmittedEvent;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import javax.annotation.Resource;

/**
 * 监听用户提交空间审核事件，在事务提交后异步发送邮件提醒。
 *
 * <p>异步执行避免 SMTP 网络耗时拖慢用户保存接口；事务提交后再读取数据，
 * 保证邮件里展示的提交记录已经落库。</p>
 */
@Component
@Slf4j
public class SpaceReviewNotifyListener {

    @Resource
    private SpaceReviewNotifier spaceReviewNotifier;

    @Async
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onSpaceReviewSubmitted(SpaceReviewSubmittedEvent event) {
        if (event == null) {
            return;
        }
        spaceReviewNotifier.sendSubmittedNotification(event.getSpaceId(), event.getSubmissionId());
    }
}
