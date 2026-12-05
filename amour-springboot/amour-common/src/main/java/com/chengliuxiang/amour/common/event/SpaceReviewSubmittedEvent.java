package com.chengliuxiang.amour.common.event;

import lombok.AllArgsConstructor;
import lombok.Getter;

/**
 * 用户提交空间公开审核后发布的事件。
 *
 * <p>审核提交事务提交成功后再发送邮件提醒，避免邮件已经发出但数据回滚。</p>
 */
@Getter
@AllArgsConstructor
public class SpaceReviewSubmittedEvent {

    private final Long spaceId;

    private final Long submissionId;
}
