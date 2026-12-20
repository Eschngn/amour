package com.chengliuxiang.amour.common.domain.dos;

import lombok.Data;

/**
 * 一次 HTTP 请求的操作日志。字段保存前均已完成白名单、脱敏与长度限制。
 */
@Data
public class RequestOperationLogDO {
    private Long id;
    private String traceId;
    private String clientType;
    private String httpMethod;
    private String requestPath;
    private int httpStatus;
    private String businessErrorCode;
    private Long userId;
    private String requestBody;
    private String responseBody;
    private String clientIp;
    private long durationMs;
    private String exceptionSummary;
    private String createTime;
}
