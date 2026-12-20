package com.chengliuxiang.amour.common.domain.mapper;

import com.chengliuxiang.amour.common.domain.dos.RequestOperationLogDO;
import com.chengliuxiang.amour.common.web.RequestLogWriteGate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Types;
import java.util.TimeZone;

/**
 * 独立连接写入请求日志。不参与业务事务、不抛写失败到请求线程，
 * 由 Filter 在业务响应完成后调用。
 */
@Component
public class RequestOperationLogWriter {
    private static final Logger LOG = LoggerFactory.getLogger(RequestOperationLogWriter.class);
    private static final String INSERT = "INSERT INTO request_operation_log "
            + "(trace_id, client_type, http_method, request_path, http_status, business_error_code, "
            + "user_id, request_body, response_body, client_ip, duration_ms, exception_summary, create_time) "
            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
    private final DataSource dataSource;

    public RequestOperationLogWriter(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    /**
     * @return true 已落库（此处不校验影响行数，便于测试），false 已记录告警
     */
    public boolean write(RequestOperationLogDO log) {
        if (log == null || log.getTraceId() == null || log.getTraceId().isEmpty()) {
            // 明确拒收无效链路，绝不补生成 traceId。
            LOG.warn("请求操作日志未写入：缺少 TraceContext traceId");
            return false;
        }
        if (RequestLogWriteGate.isWriting()) {
            return false;
        }
        RequestLogWriteGate.enter();
        try (Connection connection = dataSource.getConnection()) {
            boolean originalAutoCommit = connection.getAutoCommit();
            try {
                if (!originalAutoCommit) connection.setAutoCommit(true);
                try (PreparedStatement statement = connection.prepareStatement(INSERT)) {
                    statement.setString(1, log.getTraceId());
                    statement.setString(2, log.getClientType());
                    statement.setString(3, log.getHttpMethod());
                    statement.setString(4, log.getRequestPath());
                    statement.setInt(5, log.getHttpStatus());
                    statement.setString(6, log.getBusinessErrorCode());
                    if (log.getUserId() == null) statement.setNull(7, Types.INTEGER);
                    else statement.setLong(7, log.getUserId());
                    statement.setString(8, log.getRequestBody());
                    statement.setString(9, log.getResponseBody());
                    statement.setString(10, log.getClientIp());
                    statement.setLong(11, log.getDurationMs());
                    statement.setString(12, log.getExceptionSummary());
                    statement.setString(13, log.getCreateTime());
                    return statement.executeUpdate() == 1;
                }
            } finally {
                if (!originalAutoCommit && !connection.isClosed()) connection.setAutoCommit(false);
            }
        } catch (Exception e) {
            LOG.warn("请求操作日志写入失败: {}", e.getClass().getSimpleName());
            return false;
        } finally {
            RequestLogWriteGate.exit();
        }
    }

    public static String newCreateTime() {
        return java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
                .withZone(java.time.ZoneId.of("Asia/Shanghai"))
                .format(java.time.Instant.now());
    }
}
