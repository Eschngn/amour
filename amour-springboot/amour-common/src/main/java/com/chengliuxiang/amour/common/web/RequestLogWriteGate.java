package com.chengliuxiang.amour.common.web;

/**
 * 请求日志写库专用线程标记，避免 JDBC/MyBatis 日志再次触发请求日志写入。
 * 业务 SQL 在业务线程执行，不会被标记。
 */
public final class RequestLogWriteGate {
    private static final ThreadLocal<Boolean> WRITING = new ThreadLocal<>();

    private RequestLogWriteGate() {
    }

    public static void enter() {
        WRITING.set(Boolean.TRUE);
    }

    public static void exit() {
        WRITING.remove();
    }

    public static boolean isWriting() {
        return Boolean.TRUE.equals(WRITING.get());
    }
}
