package com.chengliuxiang.amour.admin.model.vo.operationlog;

import lombok.Data;

/**
 * 管理端操作日志分页查询条件。
 *
 * <p>所有筛选项均可省略；字符串条件为空白时按未填处理。
 * 时间格式为本地时间 {@code yyyy-MM-dd HH:mm:ss}，闭区间。</p>
 */
@Data
public class AdminOperationLogPageReqVO {

    private Long current = 1L;

    private Long size = 20L;

    private String startTime;

    private String endTime;

    private Long userId;

    private String clientType;

    private String httpMethod;

    /** 按请求中文名称字面量模糊匹配；空白时忽略。 */
    private String requestName;

    /** 为 true 时只返回失败请求；为 null 或 false 时不过滤。 */
    private Boolean onlyFailed;

    private Integer httpStatus;

    private String businessErrorCode;

    private String traceId;

    private String requestPath;
}
