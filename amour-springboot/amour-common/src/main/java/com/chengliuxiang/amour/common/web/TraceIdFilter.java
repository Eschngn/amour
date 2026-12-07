package com.chengliuxiang.amour.common.web;

import com.chengliuxiang.amour.common.utils.TraceContext;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import javax.servlet.FilterChain;
import javax.servlet.ServletException;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * 为每个 HTTP 请求建立 traceId 与开始时间。
 *
 * <p>校验失败等请求在 Controller 方法执行前就结束，ApiOperationLogAspect 不会触发；
 * 由过滤器统一写入 MDC 后，全局异常处理器与 SQL 日志仍能使用同一个 traceId。</p>
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class TraceIdFilter extends OncePerRequestFilter {

    /**
     * 只接受来自网关的简单 traceId，避免把任意请求头写进日志造成注入。
     */
    private static final Pattern SAFE_TRACE_ID = Pattern.compile("[A-Za-z0-9_-]{8,64}");

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        String traceId = resolveTraceId(request);
        MDC.put(TraceContext.MDC_KEY, traceId);
        request.setAttribute(TraceContext.REQUEST_START_TIME_ATTRIBUTE, System.currentTimeMillis());
        response.setHeader(TraceContext.RESPONSE_HEADER, traceId);
        try {
            filterChain.doFilter(request, response);
        } finally {
            MDC.remove(TraceContext.MDC_KEY);
        }
    }

    private String resolveTraceId(HttpServletRequest request) {
        String header = request.getHeader(TraceContext.RESPONSE_HEADER);
        if (header != null && SAFE_TRACE_ID.matcher(header).matches()) {
            return header;
        }
        return UUID.randomUUID().toString().replace("-", "");
    }
}
