package com.chengliuxiang.amour.common.exception;


import cn.dev33.satoken.exception.NotLoginException;
import cn.dev33.satoken.exception.NotPermissionException;
import cn.dev33.satoken.exception.NotRoleException;
import cn.dev33.satoken.exception.SaTokenException;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.utils.LogSensitiveMasker;
import com.chengliuxiang.amour.common.utils.Response;
import com.chengliuxiang.amour.common.utils.TraceContext;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindingResult;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseBody;

import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.util.Optional;


@ControllerAdvice
@Slf4j
public class GlobalExceptionHandler {
    /**
     * 捕获自定义业务异常
     * @return
     */
    @ExceptionHandler({ BizException.class })
    @ResponseBody
    public Response<Object> handleBizException(HttpServletRequest request, BizException e) {
        log.warn("API 请求失败 | traceId={} | path={} | errorCode={} | 耗时={} | message={}",
                TraceContext.currentTraceId(), request.getRequestURI(), e.getErrorCode(),
                TraceContext.elapsedText(request),
                LogSensitiveMasker.mask(e.getErrorMessage()));
        return Response.fail(e);
    }

    /**
     * 其他类型异常
     * @param request
     * @param e
     * @return
     */
    @ExceptionHandler({ Exception.class })
    @ResponseBody
    public Response<Object> handleOtherException(HttpServletRequest request, Exception e) {
        log.error("API 请求异常 | traceId={} | path={} | 耗时={} | message={} | stack={}",
                TraceContext.currentTraceId(), request.getRequestURI(),
                TraceContext.elapsedText(request), LogSensitiveMasker.mask(e.getMessage()),
                LogSensitiveMasker.maskStackTrace(e));
        return Response.fail(ResponseCodeEnum.SYSTEM_ERROR);
    }

    /**
     * 捕获参数校验异常
     * @return
     */
    @ExceptionHandler({ MethodArgumentNotValidException.class })
    @ResponseBody
    public Response<Object> handleMethodArgumentNotValidException(HttpServletRequest request, MethodArgumentNotValidException e) {
        // 参数错误异常码
        String errorCode = ResponseCodeEnum.PARAM_NOT_VALID.getErrorCode();

        // 获取 BindingResult
        BindingResult bindingResult = e.getBindingResult();

        StringBuilder sb = new StringBuilder();
        StringBuilder logSb = new StringBuilder();

        // 获取校验不通过的字段，并组合错误信息，格式为： email 邮箱格式不正确, 当前值: '123124qq.com';
        Optional.ofNullable(bindingResult.getFieldErrors()).ifPresent(errors -> {
            errors.forEach(error -> {
                sb.append(error.getField())
                        .append(" ")
                        .append(error.getDefaultMessage())
                        .append(", 当前值: '")
                        .append(error.getRejectedValue())
                        .append("'; ");
                // 日志侧对密码密文、验证码等字段直接隐藏被拒绝值；邮箱等自由文本再统一脱敏。
                Object rejectedValue = LogSensitiveMasker.isSensitiveFieldName(error.getField())
                        ? LogSensitiveMasker.MASK
                        : error.getRejectedValue();
                logSb.append(error.getField())
                        .append(" ")
                        .append(error.getDefaultMessage())
                        .append(", 当前值: '")
                        .append(rejectedValue)
                        .append("'; ");
            });
        });

        // 错误信息
        String errorMessage = sb.toString();

        // 该异常在 Controller 方法执行前抛出，切面不会触发；这里补上 traceId 与耗时，
        // 仍可与同一请求的 SQL 日志关联。
        log.warn("API 参数校验失败 | traceId={} | path={} | errorCode={} | 耗时={} | message={}",
                TraceContext.currentTraceId(), request.getRequestURI(), errorCode,
                TraceContext.elapsedText(request), LogSensitiveMasker.mask(logSb.toString()));

        return Response.fail(errorCode, errorMessage);
    }

    /**
     * 捕获请求体无法解析（非法 JSON、字段类型错误、缺少请求体）异常。
     * 统一按参数错误返回，避免字段类型错误落到 10000。
     */
    @ExceptionHandler({ HttpMessageNotReadableException.class })
    @ResponseBody
    public Response<Object> handleHttpMessageNotReadableException(HttpServletRequest request,
                                                                  HttpMessageNotReadableException e) {
        log.warn("API 请求体解析失败 | traceId={} | path={} | 耗时={} | message={}",
                TraceContext.currentTraceId(), request.getRequestURI(),
                TraceContext.elapsedText(request), LogSensitiveMasker.mask(e.getMessage()));
        return Response.fail(ResponseCodeEnum.PARAM_NOT_VALID);
    }

    /**
     * 捕获未登录异常
     * @param request
     * @param e
     * @return
     */
    @ExceptionHandler({ NotLoginException.class })
    @ResponseBody
    public Response<Object> handleNotLoginException(HttpServletRequest request, HttpServletResponse response,
                                                    NotLoginException e) {
        log.warn("API 未登录 | traceId={} | path={} | 耗时={} | message={}",
                TraceContext.currentTraceId(), request.getRequestURI(),
                TraceContext.elapsedText(request), LogSensitiveMasker.mask(e.getMessage()));
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        return Response.fail(ResponseCodeEnum.UNAUTHORIZED);
    }

    /**
     * 捕获已登录用户的角色/权限校验异常。
     */
    @ExceptionHandler({NotRoleException.class, NotPermissionException.class})
    @ResponseBody
    public Response<Object> handleForbiddenException(HttpServletRequest request, HttpServletResponse response,
                                                     SaTokenException e) {
        log.warn("API 无权限 | traceId={} | path={} | 耗时={} | message={}",
                TraceContext.currentTraceId(), request.getRequestURI(),
                TraceContext.elapsedText(request), LogSensitiveMasker.mask(e.getMessage()));
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        return Response.fail(ResponseCodeEnum.FORBIDDEN);
    }
}
