package com.chengliuxiang.amour.common.utils;

import org.slf4j.MDC;

import javax.servlet.http.HttpServletRequest;

/**
 * 请求级 traceId 与耗时上下文。
 *
 * <p>traceId 由 {@code TraceIdFilter} 在请求进入时写入 MDC，API 切面、全局异常处理器
 * 与 SQL 日志只读取同一个值，避免各链路各自生成 ID 导致无法关联。</p>
 */
public final class TraceContext {

    /**
     * MDC 中的 traceId 键名，需与 logback 的 %X{traceId} 保持一致。
     */
    public static final String MDC_KEY = "traceId";

    /**
     * 请求开始时间的 request attribute 名称。
     */
    public static final String REQUEST_START_TIME_ATTRIBUTE = "amour.requestStartTime";

    /**
     * 响应头中回传 traceId 的字段名，便于前端或网关排查。
     */
    public static final String RESPONSE_HEADER = "X-Trace-Id";

    private TraceContext() {
    }

    /**
     * 读取当前线程的 traceId；没有请求上下文时返回 null。
     */
    public static String currentTraceId() {
        return MDC.get(MDC_KEY);
    }

    /**
     * 非 Web 线程（如定时任务）没有过滤器时，由切面补一个临时 traceId。
     */
    public static String ensureTraceId() {
        String traceId = currentTraceId();
        if (traceId == null || traceId.trim().isEmpty()) {
            traceId = java.util.UUID.randomUUID().toString().replace("-", "");
            MDC.put(MDC_KEY, traceId);
            return traceId;
        }
        return traceId;
    }

    /**
     * 从请求中读取开始时间并计算耗时；缺失时返回 -1。
     */
    public static long elapsedMs(HttpServletRequest request) {
        if (request == null) {
            return -1L;
        }
        Object startTime = request.getAttribute(REQUEST_START_TIME_ATTRIBUTE);
        if (!(startTime instanceof Long)) {
            return -1L;
        }
        return Math.max(0L, System.currentTimeMillis() - (Long) startTime);
    }

    /**
     * 统一耗时展示，缺失时输出 unknown。
     */
    public static String elapsedText(HttpServletRequest request) {
        long elapsed = elapsedMs(request);
        return elapsed < 0 ? "unknown" : elapsed + "ms";
    }
}
