package com.chengliuxiang.amour.common.domain.mapper;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.chengliuxiang.amour.common.domain.dos.RequestOperationLogReadDO;
import org.apache.commons.lang3.StringUtils;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * 管理端请求操作日志只读查询。
 *
 * <p>表 {@code request_operation_log} 由采集链路写入，这里只做 SELECT：
 * 列表只取轻量摘要列，详情才读取 requestBody/responseBody 的已存储文本。</p>
 *
 * <p>查询范围仅保留 Web 端与微信小程序端的用户操作相关请求：
 * 管理控制台请求（{@code /admin/**} 及带 {@code /api} 前缀的同一路径）、
 * 未知请求端日志以及上报数据请求（{@code /analytics/**} 及带 {@code /api}
 * 前缀的同一路径，如页面浏览上报 {@code POST /analytics/page-view}）、
 * 健康检查 / 探活请求（{@code /health}、{@code /api/health} 及各自子路径）
 * 在列表、筛选、分页与详情查询中统一排除，不依赖前端隐藏。</p>
 */
public interface AdminOperationLogMapper extends com.baomidou.mybatisplus.core.mapper.BaseMapper<RequestOperationLogReadDO> {

    String CLIENT_TYPE_WEB = "web";
    String CLIENT_TYPE_MINIPROGRAM = "miniprogram";
    List<String> VISIBLE_CLIENT_TYPES = Collections.unmodifiableList(
            Arrays.asList(CLIENT_TYPE_WEB, CLIENT_TYPE_MINIPROGRAM));
    String ADMIN_PATH = "/admin";
    String API_ADMIN_PATH = "/api/admin";
    String ADMIN_PATH_PREFIX = "/admin/";
    String API_ADMIN_PATH_PREFIX = "/api/admin/";
    String REPORT_PATH = "/analytics";
    String API_REPORT_PATH = "/api/analytics";
    String REPORT_PATH_PREFIX = "/analytics/";
    String API_REPORT_PATH_PREFIX = "/api/analytics/";
    String HEALTH_PATH = "/health";
    String API_HEALTH_PATH = "/api/health";
    String HEALTH_PATH_PREFIX = "/health/";
    String API_HEALTH_PATH_PREFIX = "/api/health/";

    /**
     * 分页查询。时间参数为与 create_time 存储格式一致的本地时间字符串
     * （yyyy-MM-dd HH:mm:ss），闭区间；SQLite 文本按字典序比较即时间顺序。
     * 所有条件均使用 MyBatis 参数绑定，LIKE 关键字内部的 % / _ 按字面量处理。
     * onlyFailed 为 true 时仅保留失败请求；requestNamePaths 为 null 时不过滤，
     * 为空集合时不匹配任何记录，非空时按路径精确 IN 过滤。
     */
    default IPage<RequestOperationLogReadDO> selectOperationLogPage(long current, long size, String startTime,
                                                                    String endTime, Long userId, String clientType,
                                                                    String httpMethod, Boolean onlyFailed,
                                                                    List<String> requestNamePaths,
                                                                    Integer httpStatus, String businessErrorCode,
                                                                    String traceId, String requestPathPattern) {
        LambdaQueryWrapper<RequestOperationLogReadDO> wrapper =
                new LambdaQueryWrapper<RequestOperationLogReadDO>()
                        .select(RequestOperationLogReadDO::getId,
                                RequestOperationLogReadDO::getTraceId,
                                RequestOperationLogReadDO::getClientType,
                                RequestOperationLogReadDO::getHttpMethod,
                                RequestOperationLogReadDO::getRequestPath,
                                RequestOperationLogReadDO::getHttpStatus,
                                RequestOperationLogReadDO::getBusinessErrorCode,
                                RequestOperationLogReadDO::getUserId,
                                RequestOperationLogReadDO::getClientIp,
                                RequestOperationLogReadDO::getDurationMs,
                                RequestOperationLogReadDO::getExceptionSummary,
                                RequestOperationLogReadDO::getCreateTime)
                        .in(RequestOperationLogReadDO::getClientType, VISIBLE_CLIENT_TYPES)
                        .ne(RequestOperationLogReadDO::getRequestPath, ADMIN_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, API_ADMIN_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, REPORT_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, API_REPORT_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, HEALTH_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, API_HEALTH_PATH)
                        .apply("request_path NOT LIKE {0}", ADMIN_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", API_ADMIN_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", REPORT_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", API_REPORT_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", HEALTH_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", API_HEALTH_PATH_PREFIX + "%")
                        .ge(StringUtils.isNotBlank(startTime), RequestOperationLogReadDO::getCreateTime, startTime)
                        .le(StringUtils.isNotBlank(endTime), RequestOperationLogReadDO::getCreateTime, endTime)
                        .eq(userId != null, RequestOperationLogReadDO::getUserId, userId)
                        .eq(StringUtils.isNotBlank(clientType), RequestOperationLogReadDO::getClientType, clientType)
                        .eq(StringUtils.isNotBlank(httpMethod), RequestOperationLogReadDO::getHttpMethod, httpMethod)
                        .eq(httpStatus != null, RequestOperationLogReadDO::getHttpStatus, httpStatus)
                        .eq(StringUtils.isNotBlank(businessErrorCode),
                                RequestOperationLogReadDO::getBusinessErrorCode, businessErrorCode)
                        .eq(StringUtils.isNotBlank(traceId), RequestOperationLogReadDO::getTraceId, traceId);
        if (Boolean.TRUE.equals(onlyFailed)) {
            wrapper.and(w -> w.lt(RequestOperationLogReadDO::getHttpStatus, 200)
                    .or().ge(RequestOperationLogReadDO::getHttpStatus, 400)
                    .or().apply("TRIM(COALESCE(business_error_code, '')) <> ''")
                    .or().apply("TRIM(COALESCE(exception_summary, '')) <> ''"));
        }
        if (requestNamePaths != null) {
            if (requestNamePaths.isEmpty()) {
                wrapper.apply("1 = 0");
            } else {
                wrapper.in(RequestOperationLogReadDO::getRequestPath, requestNamePaths);
            }
        }
        if (StringUtils.isNotBlank(requestPathPattern)) {
            // 自定义参数化 LIKE：用户输入先按字面量转义 \，% 与 _ 作为普通字符匹配。
            wrapper.apply("request_path LIKE {0} ESCAPE '\\'", requestPathPattern);
        }
        wrapper.orderByDesc(RequestOperationLogReadDO::getCreateTime)
                .orderByDesc(RequestOperationLogReadDO::getId);
        return selectPage(new Page<>(current, size), wrapper);
    }

    /**
     * 详情：按主键读取整行（含已脱敏/截断后存储的 request_body、response_body 原值）。
     * 仅返回 Web 端/微信小程序端、非管理控制台、非上报数据且非健康检查请求的记录，其余视作不存在。
     */
    default RequestOperationLogReadDO selectOperationLogDetail(Long id) {
        if (id == null) {
            return null;
        }
        LambdaQueryWrapper<RequestOperationLogReadDO> wrapper =
                new LambdaQueryWrapper<RequestOperationLogReadDO>()
                        .eq(RequestOperationLogReadDO::getId, id)
                        .in(RequestOperationLogReadDO::getClientType, VISIBLE_CLIENT_TYPES)
                        .ne(RequestOperationLogReadDO::getRequestPath, ADMIN_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, API_ADMIN_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, REPORT_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, API_REPORT_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, HEALTH_PATH)
                        .ne(RequestOperationLogReadDO::getRequestPath, API_HEALTH_PATH)
                        .apply("request_path NOT LIKE {0}", ADMIN_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", API_ADMIN_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", REPORT_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", API_REPORT_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", HEALTH_PATH_PREFIX + "%")
                        .apply("request_path NOT LIKE {0}", API_HEALTH_PATH_PREFIX + "%");
        return selectOne(wrapper);
    }
}
