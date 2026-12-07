package com.chengliuxiang.amour.common.utils;

import org.springframework.validation.BindingResult;
import org.springframework.web.multipart.MultipartFile;

import javax.servlet.ServletRequest;
import javax.servlet.ServletResponse;
import java.util.Arrays;
import java.util.stream.Collectors;

/**
 * API 日志的安全展示工具。
 *
 * <p>切面与全局异常处理器共用同一套格式化规则：只记录可安全展示的参数与业务字段，
 * 上传请求只保留文件名、大小、类型等元数据，绝不读取文件内容。</p>
 */
public final class ApiLogSupport {

    /**
     * 单条日志正文的最大长度，避免超大响应撑爆日志文件。
     */
    public static final int MAX_LOG_LENGTH = 1200;

    /**
     * 单个请求参数 JSON 的最大长度。
     */
    public static final int MAX_ARG_LENGTH = 600;

    private ApiLogSupport() {
    }

    /**
     * 格式化切面入参：逐个做 JSON 序列化、脱敏与截断。
     */
    public static String formatArguments(Object[] args) {
        if (args == null || args.length == 0) {
            return "[]";
        }
        return Arrays.stream(args)
                .map(ApiLogSupport::formatArgument)
                .collect(Collectors.joining(", ", "[", "]"));
    }

    private static String formatArgument(Object arg) {
        if (arg == null) {
            return "null";
        }
        if (arg instanceof MultipartFile) {
            return formatMultipartFile((MultipartFile) arg);
        }
        if (arg instanceof MultipartFile[]) {
            return Arrays.stream((MultipartFile[]) arg)
                    .map(ApiLogSupport::formatMultipartFile)
                    .collect(Collectors.joining(", ", "[", "]"));
        }
        if (arg instanceof ServletRequest || arg instanceof ServletResponse
                || arg instanceof BindingResult) {
            return arg.getClass().getSimpleName();
        }
        if (arg instanceof byte[]) {
            return "<byte[" + ((byte[]) arg).length + "]>";
        }
        return LogSensitiveMasker.mask(abbreviate(JsonUtil.toJsonString(arg), MAX_ARG_LENGTH));
    }

    /**
     * 格式化响应业务字段：success、errorCode、message 与 data。
     *
     * <p>data 仍然走统一脱敏，登录令牌、邮箱等不会进入日志。</p>
     */
    public static String formatResponse(Object result) {
        if (result instanceof Response) {
            Response<?> response = (Response<?>) result;
            StringBuilder builder = new StringBuilder();
            builder.append("success=").append(response.isSuccess());
            builder.append(", errorCode=").append(nullToDash(response.getErrorCode()));
            String message = response.getMessage();
            if (message != null && !message.trim().isEmpty()) {
                builder.append(", message=")
                        .append(LogSensitiveMasker.mask(abbreviate(message, MAX_ARG_LENGTH)));
            }
            if (response.getData() != null) {
                builder.append(", data=")
                        .append(LogSensitiveMasker.mask(
                                abbreviate(JsonUtil.toJsonString(response.getData()), MAX_ARG_LENGTH)));
            }
            return abbreviate(builder.toString(), MAX_LOG_LENGTH);
        }
        if (result == null) {
            return "null";
        }
        return LogSensitiveMasker.mask(abbreviate(JsonUtil.toJsonString(result), MAX_LOG_LENGTH));
    }

    /**
     * 判断正常返回的响应是否携带业务失败，便于切面用 warn 记录错误码。
     */
    public static boolean isBusinessFailure(Object result) {
        return result instanceof Response && !((Response<?>) result).isSuccess();
    }

    /**
     * 读取正常返回响应的错误码，非业务响应返回 null。
     */
    public static String businessErrorCode(Object result) {
        return result instanceof Response ? ((Response<?>) result).getErrorCode() : null;
    }

    /**
     * 返回正常返回响应的业务提示，非业务响应返回 null。
     */
    public static String businessMessage(Object result) {
        return result instanceof Response ? ((Response<?>) result).getMessage() : null;
    }

    /**
     * 截断文本并标注截断，保证日志可读且不无限增长。
     */
    public static String abbreviate(String text, int maxLength) {
        if (text == null) {
            return null;
        }
        if (maxLength <= 0 || text.length() <= maxLength) {
            return text;
        }
        return text.substring(0, maxLength) + "…(已截断)";
    }

    private static String formatMultipartFile(MultipartFile file) {
        if (file == null) {
            return "null";
        }
        // 只记录上传元数据，跳过字节内容与临时路径。
        return LogSensitiveMasker.mask(String.format(
                "{file={originalFilename=%s, size=%s, contentType=%s}}",
                file.getOriginalFilename(), file.getSize(), file.getContentType()));
    }

    private static String nullToDash(String value) {
        return value == null || value.trim().isEmpty() ? "-" : value;
    }
}
