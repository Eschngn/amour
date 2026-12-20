package com.chengliuxiang.amour.common.interceptor;

import com.baomidou.mybatisplus.core.toolkit.Constants;
import com.chengliuxiang.amour.common.utils.LogSensitiveMasker;
import com.chengliuxiang.amour.common.utils.SqlLogSupport;
import com.chengliuxiang.amour.common.web.RequestLogWriteGate;
import org.apache.ibatis.executor.Executor;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.ParameterMapping;
import org.apache.ibatis.mapping.ParameterMode;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Plugin;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.reflection.MetaObject;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.ResultHandler;
import org.apache.ibatis.session.RowBounds;
import org.apache.ibatis.type.TypeHandlerRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Properties;

/**
 * MyBatis 结构化 SQL 日志。
 *
 * <p>参数名来自 {@link BoundSql#getParameterMappings()}，只对能可靠映射到业务字段的参数
 * 展示安全值；敏感字段整体掩码。无法可靠识别的语句保留 SQL 模板并提示绑定值已隐藏，
 * 不做 {@code ?} 手工替换，也不输出 P6Spy 展开后的带参 SQL。</p>
 */
@Component
@Intercepts({
        @Signature(type = Executor.class, method = "update",
                args = {MappedStatement.class, Object.class}),
        @Signature(type = Executor.class, method = "query",
                args = {MappedStatement.class, Object.class, RowBounds.class, ResultHandler.class}),
        @Signature(type = Executor.class, method = "query",
                args = {MappedStatement.class, Object.class, RowBounds.class, ResultHandler.class,
                        org.apache.ibatis.cache.CacheKey.class, BoundSql.class})
})
public class SqlLogInterceptor implements Interceptor {

    private static final Logger SQL_LOG = LoggerFactory.getLogger("amour.sql");

    private static final long SLOW_SQL_THRESHOLD_MS = 2000L;

    @Override
    public Object intercept(Invocation invocation) throws Throwable {
        if (RequestLogWriteGate.isWriting()) {
            // 请求操作日志自身的写入不进入 SQL 日志管道，杜绝递归或重复记录。
            return invocation.proceed();
        }
        String methodName = invocation.getMethod().getName();
        Object[] args = invocation.getArgs();
        if (args.length < 2 || !(args[0] instanceof MappedStatement)) {
            return invocation.proceed();
        }
        MappedStatement mappedStatement = (MappedStatement) args[0];
        Object parameter = args[1];
        if ("update".equals(methodName)) {
            return logUpdate(invocation, mappedStatement, parameter);
        }
        if ("query".equals(methodName)) {
            BoundSql boundSql = args.length >= 6 && args[5] instanceof BoundSql
                    ? (BoundSql) args[5]
                    : mappedStatement.getBoundSql(parameter);
            return logQuery(invocation, mappedStatement, parameter, boundSql);
        }
        return invocation.proceed();
    }

    private Object logUpdate(Invocation invocation, MappedStatement mappedStatement,
                             Object parameter) throws Throwable {
        long startTime = System.nanoTime();
        Object result = invocation.proceed();
        long elapsedMs = elapsedMs(startTime);
        String affectedRows = result instanceof Number ? String.valueOf(result) : "unknown";
        logStatement(mappedStatement, parameter, elapsedMs, "影响行数=" + affectedRows);
        return result;
    }

    private Object logQuery(Invocation invocation, MappedStatement mappedStatement,
                            Object parameter, BoundSql boundSql) throws Throwable {
        long startTime = System.nanoTime();
        Object result = invocation.proceed();
        long elapsedMs = elapsedMs(startTime);
        logStatement(mappedStatement, parameter, elapsedMs, null, boundSql, result);
        return result;
    }

    private void logStatement(MappedStatement mappedStatement, Object parameter, long elapsedMs,
                              String updateSummary) {
        logStatement(mappedStatement, parameter, elapsedMs, updateSummary, null, null);
    }

    private void logStatement(MappedStatement mappedStatement, Object parameter, long elapsedMs,
                              String updateSummary, BoundSql boundSql, Object queryResult) {
        try {
            if (boundSql == null) {
                boundSql = mappedStatement.getBoundSql(parameter);
            }
            List<SqlLogSupport.ParamValue> params = resolveParameters(
                    boundSql, mappedStatement.getConfiguration(), parameter);
            StringBuilder message = new StringBuilder();
            message.append("[SQL][").append(mappedStatement.getSqlCommandType()).append(']');
            if (elapsedMs >= SLOW_SQL_THRESHOLD_MS) {
                message.append("[慢 SQL]");
            }
            message.append(" mapper=").append(mappedStatement.getId())
                    .append(" 耗时=").append(elapsedMs).append("ms")
                    .append(" | SQL: ").append(SqlLogSupport.summarizeSql(boundSql.getSql()));

            if (params == null) {
                // 参数名不可靠时不展示任何绑定值，只保留 SQL 模板。
                message.append(" | 参数: ").append(SqlLogSupport.HIDDEN_PARAMS_NOTE);
            } else if (params.isEmpty()) {
                message.append(" | 参数: 无");
            } else {
                message.append(" | 参数: ")
                        .append(String.join(", ", SqlLogSupport.formatParameterPairs(params)));
            }

            if (queryResult != null || updateSummary == null) {
                message.append(" | 结果: ").append(SqlLogSupport.summarizeQueryResult(queryResult));
            } else {
                message.append(" | 结果: ").append(updateSummary);
            }

            // SQL 模板、参数值与结果摘要已分别按各自规则脱敏；
            // 这里不再对整条消息使用字段名掩码，避免把 password = ? 改写成 password = ******。
            String logText = SqlLogSupport.abbreviate(
                    message.toString(), SqlLogSupport.MAX_RESULT_LENGTH + SqlLogSupport.MAX_SQL_LENGTH);
            if (elapsedMs >= SLOW_SQL_THRESHOLD_MS) {
                SQL_LOG.warn(logText);
            } else {
                SQL_LOG.info(logText);
            }
        } catch (Exception e) {
            // 日志格式化失败不能影响业务执行。
            SQL_LOG.warn("SQL 日志格式化失败: {}", LogSensitiveMasker.mask(e.getMessage()));
        }
    }

    /**
     * 按 MyBatis 的绑定信息解析参数值。
     *
     * @return null 表示参数名不可靠，调用方应退化为 SQL 模板
     */
    private List<SqlLogSupport.ParamValue> resolveParameters(BoundSql boundSql,
                                                             Configuration configuration,
                                                             Object parameterObject) {
        List<ParameterMapping> mappings = boundSql.getParameterMappings();
        if (mappings == null || mappings.isEmpty()) {
            return new ArrayList<>();
        }
        TypeHandlerRegistry typeHandlerRegistry = configuration.getTypeHandlerRegistry();
        MetaObject metaObject = parameterObject == null ? null : configuration.newMetaObject(parameterObject);
        List<SqlLogSupport.ParamValue> params = new ArrayList<>(mappings.size());
        for (ParameterMapping mapping : mappings) {
            if (mapping.getMode() == ParameterMode.OUT) {
                continue;
            }
            String property = mapping.getProperty();
            if (property == null || property.trim().isEmpty()
                    || SqlLogSupport.isOpaqueProperty(property)) {
                return null;
            }
            Object value;
            try {
                if (boundSql.hasAdditionalParameter(property)) {
                    value = boundSql.getAdditionalParameter(property);
                } else if (parameterObject == null) {
                    value = null;
                } else if (typeHandlerRegistry.hasTypeHandler(parameterObject.getClass())) {
                    value = parameterObject;
                } else if (metaObject != null) {
                    value = metaObject.getValue(property);
                } else {
                    return null;
                }
            } catch (Exception e) {
                return null;
            }
            // MyBatis-Plus 参数对象里的 ew（Wrapper）会把条件值内联进 SQL，
            // 无法按字段名可靠识别，整条语句退化为模板日志。
            if (Constants.WRAPPER.equals(property)) {
                return null;
            }
            params.add(new SqlLogSupport.ParamValue(property, value));
        }
        return params;
    }

    private long elapsedMs(long startNanos) {
        return Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
    }

    @Override
    public Object plugin(Object target) {
        return Plugin.wrap(target, this);
    }

    @Override
    public void setProperties(Properties properties) {
        // 无需额外配置。
    }
}
