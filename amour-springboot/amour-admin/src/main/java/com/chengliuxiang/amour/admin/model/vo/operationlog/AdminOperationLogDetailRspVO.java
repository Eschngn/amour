package com.chengliuxiang.amour.admin.model.vo.operationlog;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 管理端操作日志详情。
 *
 * <p>{@code requestBody}/{@code responseBody} 原样返回采集时已脱敏、截断后的存储文本，
 * 不做解码、反脱敏或重新拼装。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AdminOperationLogDetailRspVO {

    private Long id;

    private String traceId;

    private String clientType;

    private String httpMethod;

    private String requestPath;

    /** 按现有接口定义与 requestPath/httpMethod 生成的具体请求名称。 */
    private String requestName;

    private Integer httpStatus;

    private String businessErrorCode;

    private Long userId;

    private String userDisplayName;

    private String userAmourId;

    private String clientIp;

    private Long durationMs;

    private String exceptionSummary;

    private String createTime;

    private String requestBody;

    private String responseBody;
}
