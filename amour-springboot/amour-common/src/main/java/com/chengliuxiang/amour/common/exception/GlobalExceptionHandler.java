package com.chengliuxiang.amour.common.exception;


import cn.dev33.satoken.exception.NotLoginException;
import cn.dev33.satoken.exception.NotPermissionException;
import cn.dev33.satoken.exception.NotRoleException;
import cn.dev33.satoken.exception.SaTokenException;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.utils.LogSensitiveMasker;
import com.chengliuxiang.amour.common.utils.Response;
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
        log.warn("{} request fail, errorCode: {}, errorMessage: {}", request.getRequestURI(), e.getErrorCode(), e.getErrorMessage());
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
        log.error("{} request error, ", request.getRequestURI(), e);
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

        // 获取校验不通过的字段，并组合错误信息，格式为： email 邮箱格式不正确, 当前值: '123124qq.com';
        Optional.ofNullable(bindingResult.getFieldErrors()).ifPresent(errors -> {
            errors.forEach(error ->
                    sb.append(error.getField())
                            .append(" ")
                            .append(error.getDefaultMessage())
                            .append(", 当前值: '")
                            .append(error.getRejectedValue())
                            .append("'; ")

            );
        });

        // 错误信息
        String errorMessage = sb.toString();

        // 被拒绝的入参可能包含邮箱等个人信息，写日志前统一脱敏。
        log.warn("{} request error, errorCode: {}, errorMessage: {}", request.getRequestURI(), errorCode,
                LogSensitiveMasker.mask(errorMessage));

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
        log.warn("{} request body not readable: {}", request.getRequestURI(), e.getMessage());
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
        log.error("{} request error, ", request.getRequestURI(), e);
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
        log.warn("{} request forbidden: {}", request.getRequestURI(), e.getMessage());
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        return Response.fail(ResponseCodeEnum.FORBIDDEN);
    }
}
