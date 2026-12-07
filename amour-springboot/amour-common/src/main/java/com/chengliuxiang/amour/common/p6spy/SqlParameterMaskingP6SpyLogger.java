package com.chengliuxiang.amour.common.p6spy;

import com.chengliuxiang.amour.common.utils.SqlLogSupport;
import com.p6spy.engine.spy.appender.MessageFormattingStrategy;

/**
 * P6Spy 慢 SQL 格式化器：只输出 SQL 模板，不输出参数取值。
 *
 * <p>普通 SQL 的绑定值与结果摘要由 {@code SqlLogInterceptor} 基于 MyBatis 的
 * ParameterMapping 结构化输出。P6Spy 位于 JDBC 驱动层，无法可靠判断每个参数的
 * 业务字段名，因此这里始终使用 {@code prepared}（{@code ?} 占位符模板），
 * 并明确提示绑定值已隐藏，避免密码摘要、邮箱等字段进入日志。</p>
 */
public class SqlParameterMaskingP6SpyLogger implements MessageFormattingStrategy {

    @Override
    public String formatMessage(int connectionId, String now, long elapsed, String category,
                                String prepared, String sql, String url) {
        StringBuilder message = new StringBuilder();
        message.append("[P6Spy][").append(category == null ? "UNKNOWN" : category).append(']');
        if ("outage".equalsIgnoreCase(category)) {
            message.append("[慢 SQL]");
        }
        message.append(" 耗时=").append(elapsed).append("ms");
        if (prepared == null || prepared.trim().isEmpty()) {
            message.append(" | SQL: <模板不可用，语句内容已隐藏>");
        } else {
            message.append(" | SQL: ").append(SqlLogSupport.summarizeSql(prepared));
        }
        message.append(" | ").append(SqlLogSupport.HIDDEN_PARAMS_NOTE);
        return message.toString();
    }
}
