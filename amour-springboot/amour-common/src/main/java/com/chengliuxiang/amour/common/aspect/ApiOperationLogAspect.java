package com.chengliuxiang.amour.common.aspect;

import com.chengliuxiang.amour.common.utils.ApiLogSupport;
import com.chengliuxiang.amour.common.utils.TraceContext;
import lombok.extern.slf4j.Slf4j;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.aspectj.lang.annotation.Pointcut;
import org.aspectj.lang.reflect.MethodSignature;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;

import java.lang.reflect.Method;

@Aspect
@Component
@Slf4j
public class ApiOperationLogAspect {

    /**
     * 以自定义 @ApiOperationLog 注解为切点，凡是添加 @ApiOperationLog 的方法，都会执行环绕中的代码
     */
    @Pointcut("@annotation(com.chengliuxiang.amour.common.aspect.ApiOperationLog)")
    public void apiOperationLog() {
    }

    /**
     * 环绕。
     *
     * <p>traceId 优先复用 TraceIdFilter 写入的值，保证 API、异常与 SQL 日志使用同一个 ID；
     * 只有非 Web 线程调用时才生成临时 traceId 并在结束时清理。</p>
     */
    @Around("apiOperationLog()")
    public Object doAround(ProceedingJoinPoint joinPoint) throws Throwable {
        String existingTraceId = TraceContext.currentTraceId();
        boolean createdTraceId = existingTraceId == null || existingTraceId.trim().isEmpty();
        try {
            String traceId = TraceContext.ensureTraceId();
            // 请求开始时间
            long startTime = System.currentTimeMillis();

            // 获取被请求的类和方法
            String className = joinPoint.getTarget().getClass().getSimpleName();
            String methodName = joinPoint.getSignature().getName();

            // 请求入参：上传文件只保留元数据，敏感字段统一脱敏。
            String argsJsonStr = ApiLogSupport.formatArguments(joinPoint.getArgs());

            // 功能描述信息
            String description = getApiOperationLogDescription(joinPoint);

            log.info("API 请求开始 | traceId={} | [{}] | 参数={} | 类={} | 方法={}",
                    traceId, description, argsJsonStr, className, methodName);

            // 执行切点方法
            Object result = joinPoint.proceed();

            // 执行耗时
            long executionTime = System.currentTimeMillis() - startTime;
            String responseSummary = ApiLogSupport.formatResponse(result);

            if (ApiLogSupport.isBusinessFailure(result)) {
                log.warn("API 请求结束 | traceId={} | [{}] | 耗时={}ms | errorCode={} | 响应={}",
                        traceId, description, executionTime,
                        ApiLogSupport.businessErrorCode(result), responseSummary);
            } else {
                log.info("API 请求结束 | traceId={} | [{}] | 耗时={}ms | 响应={}",
                        traceId, description, executionTime, responseSummary);
            }

            return result;
        } finally {
            if (createdTraceId) {
                MDC.remove(TraceContext.MDC_KEY);
            }
        }
    }

    /**
     * 获取注解的描述信息
     *
     * @param joinPoint
     * @return
     */
    private String getApiOperationLogDescription(ProceedingJoinPoint joinPoint) {
        // 1. 从 ProceedingJoinPoint 获取 MethodSignature
        MethodSignature signature = (MethodSignature) joinPoint.getSignature();

        // 2. 使用 MethodSignature 获取当前被注解的 Method
        Method method = signature.getMethod();

        // 3. 从 Method 中提取 ApiOperationLog 注解
        ApiOperationLog apiOperationLog = method.getAnnotation(ApiOperationLog.class);

        // 4. 从 ApiOperationLog 注解中获取 description 属性
        return apiOperationLog.description();
    }

}
