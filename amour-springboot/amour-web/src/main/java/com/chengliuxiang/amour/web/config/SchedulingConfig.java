package com.chengliuxiang.amour.web.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * 启用应用内定时任务（页面浏览事件清理）与异步任务（审核提交邮件提醒）。
 */
@Configuration
@EnableScheduling
@EnableAsync
public class SchedulingConfig {
}
