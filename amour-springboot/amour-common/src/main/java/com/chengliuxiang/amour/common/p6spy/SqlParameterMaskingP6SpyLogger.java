package com.chengliuxiang.amour.common.p6spy;

import com.baomidou.mybatisplus.extension.p6spy.P6SpyLogger;
import com.p6spy.engine.spy.appender.MessageFormattingStrategy;

/**
 * 只输出 SQL 模板、不输出参数取值的 P6Spy 日志格式化器。
 *
 * <p>MyBatis-Plus 自带的 {@link P6SpyLogger} 打印的是「已回填参数」的语句，
 * 密码摘要、绑定邮箱等字段会原样进入控制台。这里改用占位符语句（{@code ?}），
 * 保留语句结构与耗时，方便排查慢 SQL，同时保证任何参数值都不会被打印。</p>
 *
 * <p>通过 spy.properties 的 {@code logMessageFormat} 启用。</p>
 */
public class SqlParameterMaskingP6SpyLogger implements MessageFormattingStrategy {

    private final MessageFormattingStrategy delegate = new P6SpyLogger();

    @Override
    public String formatMessage(int connectionId, String now, long elapsed, String category,
                                String prepared, String sql, String url) {
        // 第二个参数传 prepared：让委托方打印占位符语句，丢弃已回填参数的 sql。
        return delegate.formatMessage(connectionId, now, elapsed, category, prepared, prepared, url);
    }
}
