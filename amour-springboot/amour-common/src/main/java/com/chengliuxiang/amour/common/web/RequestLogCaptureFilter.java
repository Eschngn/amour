package com.chengliuxiang.amour.common.web;

import com.chengliuxiang.amour.common.domain.dos.RequestOperationLogDO;
import com.chengliuxiang.amour.common.domain.mapper.RequestOperationLogWriter;
import com.chengliuxiang.amour.common.utils.TraceContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import javax.servlet.FilterChain;
import javax.servlet.ServletException;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletRequestWrapper;
import javax.servlet.http.HttpServletResponse;
import javax.servlet.http.HttpServletResponseWrapper;
import javax.servlet.http.Part;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collection;
import java.util.Locale;

/**
 * 所有进入应用的 HTTP 请求（含未登录、参数错误、上传、异常）在一个位置完成采集。
 * 在 TraceIdFilter 之内运行且仅读取已有 MDC traceId；不修改原响应或认证判断。
 * 入口读取登录态还依赖 Spring Boot OrderedRequestContextFilter（order = -105）先绑定
 * RequestContextHolder，因此必须晚于它执行（见 {@link #ORDER}）。
 */
@Component
@Order(RequestLogCaptureFilter.ORDER)
public class RequestLogCaptureFilter extends OncePerRequestFilter {
    /**
     * 晚于 TraceIdFilter(HIGHEST_PRECEDENCE) 与 OrderedRequestContextFilter(-105)：
     * 入口的 StpUtil 登录态快照需要 RequestContextHolder 中的本次请求，不能提前到请求上下文绑定之前。
     * 正值仍早于 DispatcherServlet 入站处理，可覆盖 Controller、鉴权拦截器及异常响应。
     */
    public static final int ORDER = -100;

    private static final Logger LOG = LoggerFactory.getLogger(RequestLogCaptureFilter.class);
    public static final String EXCEPTION_ATTRIBUTE = "amour.requestLogException";
    private final RequestOperationLogWriter writer;

    public RequestLogCaptureFilter(RequestOperationLogWriter writer) {
        this.writer = writer;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            chain.doFilter(request, response);
            return;
        }
        String path = request.getRequestURI() == null ? "" : request.getRequestURI();
        if (isHealthCheckPath(path)) {
            // 健康检查 / 小程序开发版探活不属于业务操作，直接透传、不采集。
            chain.doFilter(request, response);
            return;
        }
        String traceId = TraceContext.currentTraceId();
        if (traceId == null || traceId.trim().isEmpty()) {
            // 允许单独部署过滤器时仍按请求序号进入，但不生成任何 traceId；不阻断业务。
            LOG.warn("请求操作日志缺少 TraceContext traceId，跳过采集");
            chain.doFilter(request, response);
            return;
        }
        final long startNanos = System.nanoTime();
        final Long userOnEnter = currentLoginUserId();
        String method = request.getMethod() == null ? "UNKNOWN" : request.getMethod().toUpperCase(Locale.ROOT);
        String clientType = RequestLogSupport.clientType(request.getHeader(RequestLogSupport.CLIENT_HEADER));
        String clientIp = RequestLogSupport.clientIp(request.getRemoteAddr(), request.getHeader("X-Forwarded-For"));
        String contentType = request.getContentType() == null ? "" : request.getContentType().toLowerCase(Locale.ROOT);
        boolean multipart = contentType.startsWith("multipart/form-data");
        boolean form = contentType.startsWith("application/x-www-form-urlencoded");
        boolean text = contentType.startsWith("text/") || contentType.contains("json")
                || contentType.contains("xml") || contentType.contains("javascript");
        String requestBody = "";
        LimitedRequest limited = null;
        if (method.equals("POST") || method.equals("PUT") || method.equals("PATCH")
                || method.equals("DELETE")) {
            if (text || form) {
                try {
                    limited = new LimitedRequest(request);
                    request = limited;
                } catch (Exception e) {
                    requestBody = RequestLogSupport.OMITTED;
                }
            } else if (!multipart && !form && contentType.startsWith("application/")) {
                requestBody = RequestLogSupport.OMITTED;
            }
        }
        LimitedResponse capture = new LimitedResponse(response);
        Throwable failure = null;
        String status = String.valueOf(response.getStatus());
        String responseBody = "";
        String exceptionSummary = "";
        try {
            chain.doFilter(request, capture);
            status = "" + capture.getStatus();
        } catch (IOException e) {
            failure = e;
            status = "" + capture.getStatus();
            exceptionSummary = RequestLogSupport.exceptionSummary(e);
            throw e;
        } catch (ServletException e) {
            failure = e;
            status = "" + capture.getStatus();
            exceptionSummary = RequestLogSupport.exceptionSummary(e);
            throw e;
        } catch (RuntimeException e) {
            failure = e;
            status = "" + capture.getStatus();
            exceptionSummary = RequestLogSupport.exceptionSummary(e);
            throw e;
        } catch (Error e) {
            failure = e;
            status = "" + capture.getStatus();
            exceptionSummary = RequestLogSupport.exceptionSummary(e);
            throw e;
        } finally {
            try {
                // 即使业务抛出，异常处理器写下的响应也完成刷出；finally 才提交本次日志。
                capture.flushBody();
            } catch (IOException flushFailure) {
                LOG.warn("请求日志响应刷出失败");
            }
            status = "" + capture.getStatus();
            responseBody = capture.text();
            long durationMs = Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
            if (failure == null) {
                Exception summary = capture.getIOException();
                if (summary != null) exceptionSummary = RequestLogSupport.exceptionSummary(summary);
            }
            try {
                StatusAndError parsed = new StatusAndError(status, responseBody);
                // 普通链内错误由 Spring 异常响应捕获，原始未处理异常由外层容器兜底。
                if (failure != null && exceptionSummary.isEmpty()) exceptionSummary = RequestLogSupport.exceptionSummary(failure);
                RequestOperationLogDO row = new RequestOperationLogDO();
                row.setTraceId(traceId);
                row.setClientType(clientType);
                row.setHttpMethod(method);
                row.setRequestPath(RequestLogSupport.limitText(path, 512));
                row.setHttpStatus(parsed.httpStatus);
                row.setBusinessErrorCode(parsed.errorCode);
                row.setUserId(userId(userOnEnter));
                row.setRequestBody(inputBody(request, limited, multipart, form, requestBody));
                row.setResponseBody(RequestLogSupport.formatJson(responseBody));
                row.setClientIp(clientIp);
                row.setDurationMs(durationMs);
                row.setExceptionSummary(exceptionSummary);
                row.setCreateTime(RequestOperationLogWriter.newCreateTime());
                writer.write(row);
            } catch (Exception e) {
                LOG.warn("请求操作日志采集失败: {}", e.getClass().getSimpleName());
            }
        }
    }

    private String inputBody(HttpServletRequest request, LimitedRequest limited, boolean multipart,
                             boolean form, String raw) {
        try {
            if (multipart) {
                // Servlet 3.1 的解析结果在请求生命周期内可重复访问，容器按上下文
                // 配置惰性解析；这里只读 Part 元数据，不主动复制或解析文件字节。
                Collection<Part> parts = request.getParts();
                return RequestLogSupport.formatParts(parts);
            }
            String query = RequestLogSupport.formatQueryString(request.getQueryString());
            String body = raw;
            if (limited != null) {
                String text = limited.text();
                body = form ? RequestLogSupport.formatQueryString(text) : RequestLogSupport.formatJson(text);
                if (body.isEmpty() && form && request.getParameterMap() != null
                        && !request.getParameterMap().isEmpty()) {
                    // Mock/预解析参数容器已消耗输入流时，仍保留表单字段；query 不丢。
                    body = RequestLogSupport.formatForm(request.getParameterMap());
                }
            }
            if (!query.isEmpty() && !body.isEmpty()) return "query=" + query + "&body=" + body;
            if (!query.isEmpty()) return query;
            return body;
        } catch (Exception e) {
            return RequestLogSupport.OMITTED;
        }
    }

    /** 健康检查路径：仅精确匹配 /health、/api/health 及其子路径，不影响 /health-check 等业务路径。 */
    private static boolean isHealthCheckPath(String path) {
        return "/health".equals(path) || "/api/health".equals(path)
                || path.startsWith("/health/") || path.startsWith("/api/health/");
    }

    private Long userId(Long userOnEnter) {
        try {
            // Filter 的 finally 在 DispatcherServlet 清零框架上下文之后执行，此时
            // StpUtil 取不到请求。读取本轮进入过滤器前已解析的登录态（若存在），
            // 不调用 Sa-Token 强制鉴权、不改变业务；匿名或解析失败不写用户。
            Object cached = userOnEnter;
            if (cached instanceof Long) {
                return (Long) cached;
            }
        } catch (Exception ignored) {
            // 无法确定用户时不猜测，只保留请求上下文。
        }
        return null;
    }

    /** 登录用户的非权威快照，仅用于日志维度；不参与鉴权。 */
    private Long currentLoginUserId() {
        try {
            if (cn.dev33.satoken.stp.StpUtil.isLogin()) {
                String loginId = cn.dev33.satoken.stp.StpUtil.getLoginIdAsString();
                if (loginId != null) {
                    return Long.valueOf(loginId);
                }
            }
        } catch (Exception ignored) {
            // 业务请求可能本来就没有登录态，或 Sa-Token 尚未建立上下文。
        }
        return null;
    }

    private static class StatusAndError {
        final int httpStatus;
        final String errorCode;

        StatusAndError(String status, String responseBody) {
            int parsed = 0;
            try { parsed = Integer.parseInt(status); } catch (Exception ignored) {}
            this.httpStatus = parsed;
            this.errorCode = RequestLogSupport.jsonFailureCode(responseBody);
        }
    }

    /** 记录读到的输入前缀，完整转发原请求流，不改变业务读取的正文。 */
    private static class LimitedRequest extends HttpServletRequestWrapper {
        private final ByteArrayOutputStream preview = new ByteArrayOutputStream();
        private final java.io.InputStream input;

        LimitedRequest(HttpServletRequest request) {
            super(request);
            java.io.InputStream original;
            try {
                original = request.getInputStream();
            } catch (IOException e) {
                original = new java.io.ByteArrayInputStream(new byte[0]);
            }
            input = new java.io.BufferedInputStream(original);
        }

        @Override public java.io.BufferedReader getReader() throws IOException {
            return new java.io.BufferedReader(new java.io.InputStreamReader(getInputStream(),
                    java.nio.charset.Charset.forName(getCharacterEncoding() == null ? "UTF-8" : getCharacterEncoding())));
        }

        @Override public javax.servlet.ServletInputStream getInputStream() {
            return new javax.servlet.ServletInputStream() {
                @Override public boolean isFinished() {
                    try { return input.available() <= 0; } catch (IOException e) { return true; }
                }

                @Override public boolean isReady() { return true; }

                @Override public void setReadListener(javax.servlet.ReadListener listener) {
                    // MVC 同步链不使用 Servlet 3.1 非阻塞读取。
                }

                @Override public int read() throws IOException {
                    int c = input.read();
                    if (c != -1 && preview.size() < RequestLogSupport.MAX_INPUT_BYTES) preview.write(c);
                    return c;
                }

                @Override public int read(byte[] b, int off, int len) throws IOException {
                    int n = input.read(b, off, len);
                    if (n > 0) {
                        int room = RequestLogSupport.MAX_INPUT_BYTES - preview.size();
                        if (room > 0) preview.write(b, off, Math.min(room, n));
                    }
                    return n;
                }

        @Override public void close() { /* 容器拥有原请求流生命周期。 */ }
            };
        }

        String text() {
            byte[] bytes = preview.toByteArray();
            boolean truncated = false;
            if (bytes.length == RequestLogSupport.MAX_INPUT_BYTES) {
                try {
                    truncated = input.available() > 0;
                } catch (IOException ignored) {}
            }
            return RequestLogSupport.text(bytes, bytes.length, truncated);
        }
    }

    /** 只转存响应前缀；响应字节原样写回，业务写入独立于日志。 */
    private static class LimitedResponse extends HttpServletResponseWrapper {
        private final ByteArrayOutputStream preview = new ByteArrayOutputStream();
        private final javax.servlet.ServletOutputStream output;
        private final java.io.PrintWriter writer;
        private boolean overflow;
        private IOException ioFailure;

        LimitedResponse(HttpServletResponse response) throws IOException {
            super(response);
            output = new javax.servlet.ServletOutputStream() {
                @Override public boolean isReady() { return true; }
                @Override public void setWriteListener(javax.servlet.WriteListener listener) {}
                @Override public void write(int b) throws IOException {
                    try { response.getOutputStream().write(b); } catch (IOException e) { ioFailure = e; throw e; }
                    capture(new byte[]{(byte) b}, 0, 1);
                }
                @Override public void write(byte[] b, int off, int len) throws IOException {
                    try { response.getOutputStream().write(b, off, len); } catch (IOException e) { ioFailure = e; throw e; }
                    capture(b, off, len);
                }
                @Override public void flush() throws IOException { response.flushBuffer(); }
            };
            final String encoding = response.getCharacterEncoding() == null ? "UTF-8" : response.getCharacterEncoding();
            writer = new java.io.PrintWriter(new java.io.OutputStreamWriter(output, encoding)) {
                @Override public void close() { flush(); }
            };
        }

        private void capture(byte[] b, int off, int len) {
            int room = RequestLogSupport.MAX_RESPONSE_CHARS * 4 - preview.size();
            if (room > 0) preview.write(b, off, Math.min(room, len));
            if (len > room) overflow = true;
        }

        @Override public javax.servlet.ServletOutputStream getOutputStream() { return output; }
        @Override public java.io.PrintWriter getWriter() { return writer; }
        @Override public void flushBuffer() throws IOException { writer.flush(); }

        @Override public void resetBuffer() {
            super.resetBuffer();
            preview.reset();
            overflow = false;
        }

        @Override public void reset() {
            super.reset();
            preview.reset();
            overflow = false;
        }


        void flushBody() throws IOException { writer.flush(); }
        IOException getIOException() { return ioFailure; }
        String text() { return RequestLogSupport.text(preview.toByteArray(), preview.size(), overflow); }
    }
}
