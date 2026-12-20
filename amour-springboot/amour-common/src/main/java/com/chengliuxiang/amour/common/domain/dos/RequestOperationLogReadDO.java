package com.chengliuxiang.amour.common.domain.dos;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

/**
 * 管理端只读的请求操作日志行。
 *
 * <p>仅用于查询既有 {@code request_operation_log} 表；不参与采集/写入，
 * 与写入侧 {@link RequestOperationLogDO} 及表结构互不影响。</p>
 */
@Data
@TableName("request_operation_log")
public class RequestOperationLogReadDO {

    @TableId(value = "id", type = IdType.AUTO)
    private Long id;

    private String traceId;

    private String clientType;

    private String httpMethod;

    private String requestPath;

    private Integer httpStatus;

    private String businessErrorCode;

    private Long userId;

    private String requestBody;

    private String responseBody;

    private String clientIp;

    private Long durationMs;

    private String exceptionSummary;

    private String createTime;
}
