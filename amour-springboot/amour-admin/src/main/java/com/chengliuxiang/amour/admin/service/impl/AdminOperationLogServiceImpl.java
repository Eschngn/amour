package com.chengliuxiang.amour.admin.service.impl;

import com.baomidou.mybatisplus.core.metadata.IPage;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogDetailReqVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogDetailRspVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogPageReqVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogPageRspVO;
import com.chengliuxiang.amour.admin.service.AdminOperationLogService;
import com.chengliuxiang.amour.admin.util.OperationLogRequestNameResolver;
import com.chengliuxiang.amour.common.domain.dos.RequestOperationLogReadDO;
import com.chengliuxiang.amour.common.domain.dos.UserDO;
import com.chengliuxiang.amour.common.domain.mapper.AdminOperationLogMapper;
import com.chengliuxiang.amour.common.domain.mapper.UserMapper;
import com.chengliuxiang.amour.common.enums.ResponseCodeEnum;
import com.chengliuxiang.amour.common.exception.BizException;
import com.chengliuxiang.amour.common.model.PageResult;
import com.chengliuxiang.amour.common.utils.Response;
import org.springframework.stereotype.Service;

import javax.annotation.Resource;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 管理端请求操作日志只读查询实现。
 *
 * <p>只读取既有 {@code request_operation_log} 表，不触达采集/写入链路；
 * 时间筛选按存储格式（本地时间 yyyy-MM-dd HH:mm:ss）字符串比较，闭区间。</p>
 */
@Service
public class AdminOperationLogServiceImpl implements AdminOperationLogService {

    private static final long DEFAULT_CURRENT = 1L;
    private static final long DEFAULT_SIZE = 20L;
    private static final long MAX_SIZE = 100L;

    /**
     * 与 create_time 存储格式一致；STRICT 拒绝 2026-02-30、25:00:00 等非法时间。
     */
    private static final DateTimeFormatter TIME_FORMATTER =
            DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss").withResolverStyle(ResolverStyle.STRICT);

    @Resource
    private AdminOperationLogMapper adminOperationLogMapper;

    @Resource
    private UserMapper userMapper;

    @Override
    public Response<PageResult<AdminOperationLogPageRspVO>> findPage(AdminOperationLogPageReqVO reqVO) {
        AdminOperationLogPageReqVO query = reqVO == null ? new AdminOperationLogPageReqVO() : reqVO;
        long current = query.getCurrent() == null || query.getCurrent() < 1 ? DEFAULT_CURRENT : query.getCurrent();
        long size = query.getSize() == null || query.getSize() < 1
                ? DEFAULT_SIZE : Math.min(query.getSize(), MAX_SIZE);

        String startTime = normalizeTime(query.getStartTime(), "startTime");
        String endTime = normalizeTime(query.getEndTime(), "endTime");
        Long userId = query.getUserId();
        String clientType = trimToNull(query.getClientType());
        if (clientType != null) {
            clientType = clientType.toLowerCase(Locale.ROOT);
            if (!AdminOperationLogMapper.VISIBLE_CLIENT_TYPES.contains(clientType)) {
                // 手工传入管理控制台取值或未知请求端时不返回任何日志（不报错、不回落为查全部）。
                return Response.success(PageResult.<AdminOperationLogPageRspVO>builder()
                        .current(current)
                        .size(size)
                        .total(0L)
                        .records(Collections.emptyList())
                        .build());
            }
        }
        String httpMethod = trimToNull(query.getHttpMethod());
        if (httpMethod != null) {
            httpMethod = httpMethod.toUpperCase(Locale.ROOT);
        }
        Integer httpStatus = query.getHttpStatus();
        String businessErrorCode = trimToNull(query.getBusinessErrorCode());
        String traceId = trimToNull(query.getTraceId());
        String requestPathKeyword = trimToNull(query.getRequestPath());
        String requestPathPattern = requestPathKeyword == null
                ? null : "%" + escapeLike(requestPathKeyword) + "%";
        String requestNameKeyword = trimToNull(query.getRequestName());
        List<String> requestNamePaths = null;
        if (requestNameKeyword != null) {
            requestNamePaths = OperationLogRequestNameResolver
                    .findNormalizedPathsByRequestName(requestNameKeyword);
            if (requestNamePaths.isEmpty()) {
                return Response.success(PageResult.<AdminOperationLogPageRspVO>builder()
                        .current(current)
                        .size(size)
                        .total(0L)
                        .records(Collections.emptyList())
                        .build());
            }
        }
        Boolean onlyFailed = Boolean.TRUE.equals(query.getOnlyFailed());

        IPage<RequestOperationLogReadDO> page = adminOperationLogMapper.selectOperationLogPage(
                current, size, startTime, endTime, userId, clientType, httpMethod, onlyFailed,
                requestNamePaths, httpStatus, businessErrorCode, traceId, requestPathPattern);

        List<RequestOperationLogReadDO> rows = page.getRecords() == null
                ? Collections.emptyList() : page.getRecords();
        Map<Long, UserDO> users = loadUsers(rows);
        List<AdminOperationLogPageRspVO> records = new ArrayList<>(rows.size());
        for (RequestOperationLogReadDO row : rows) {
            UserDO user = row.getUserId() == null ? null : users.get(row.getUserId());
            records.add(AdminOperationLogPageRspVO.builder()
                    .id(row.getId())
                    .traceId(row.getTraceId())
                    .clientType(row.getClientType())
                    .httpMethod(row.getHttpMethod())
                    .requestPath(row.getRequestPath())
                    .requestName(OperationLogRequestNameResolver.resolve(row.getRequestPath(), row.getHttpMethod()))
                    .httpStatus(row.getHttpStatus())
                    .businessErrorCode(row.getBusinessErrorCode())
                    .userId(row.getUserId())
                    .userDisplayName(user == null ? null : user.getDisplayName())
                    .userAmourId(user == null ? null : user.getAmourId())
                    .clientIp(row.getClientIp())
                    .durationMs(row.getDurationMs())
                    .exceptionSummary(row.getExceptionSummary())
                    .createTime(row.getCreateTime())
                    .build());
        }
        return Response.success(PageResult.<AdminOperationLogPageRspVO>builder()
                .current(page.getCurrent())
                .size(page.getSize())
                .total(page.getTotal())
                .records(records)
                .build());
    }

    @Override
    public Response<AdminOperationLogDetailRspVO> findDetail(AdminOperationLogDetailReqVO reqVO) {
        if (reqVO == null || reqVO.getId() == null) {
            throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID);
        }
        RequestOperationLogReadDO row = adminOperationLogMapper.selectOperationLogDetail(reqVO.getId());
        if (row == null) {
            throw new BizException(ResponseCodeEnum.OPERATION_LOG_NOT_EXIST);
        }
        UserDO user = null;
        if (row.getUserId() != null) {
            List<UserDO> users = userMapper.findUsersByIds(Collections.singletonList(row.getUserId()));
            if (users != null && !users.isEmpty()) {
                user = users.get(0);
            }
        }
        return Response.success(AdminOperationLogDetailRspVO.builder()
                .id(row.getId())
                .traceId(row.getTraceId())
                .clientType(row.getClientType())
                .httpMethod(row.getHttpMethod())
                .requestPath(row.getRequestPath())
                .requestName(OperationLogRequestNameResolver.resolve(row.getRequestPath(), row.getHttpMethod()))
                .httpStatus(row.getHttpStatus())
                .businessErrorCode(row.getBusinessErrorCode())
                .userId(row.getUserId())
                .userDisplayName(user == null ? null : user.getDisplayName())
                .userAmourId(user == null ? null : user.getAmourId())
                .clientIp(row.getClientIp())
                .durationMs(row.getDurationMs())
                .exceptionSummary(row.getExceptionSummary())
                .createTime(row.getCreateTime())
                // 原样透传采集时已脱敏/截断后的存储文本，不做解码、反脱敏或重排。
                .requestBody(row.getRequestBody())
                .responseBody(row.getResponseBody())
                .build());
    }

    private Map<Long, UserDO> loadUsers(List<RequestOperationLogReadDO> rows) {
        Set<Long> userIds = new LinkedHashSet<>();
        for (RequestOperationLogReadDO row : rows) {
            if (row.getUserId() != null) {
                userIds.add(row.getUserId());
            }
        }
        if (userIds.isEmpty()) {
            return Collections.emptyMap();
        }
        List<UserDO> users = userMapper.findUsersByIds(userIds);
        if (users == null || users.isEmpty()) {
            return Collections.emptyMap();
        }
        Map<Long, UserDO> map = new HashMap<>();
        for (UserDO user : users) {
            if (user != null && user.getId() != null) {
                map.putIfAbsent(user.getId(), user);
            }
        }
        return map;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String normalizeTime(String value, String field) {
        String text = trimToNull(value);
        if (text == null) {
            return null;
        }
        try {
            return LocalDateTime.parse(text, TIME_FORMATTER).format(TIME_FORMATTER);
        } catch (DateTimeParseException e) {
            throw new BizException(ResponseCodeEnum.PARAM_NOT_VALID.getErrorCode(),
                    field + " 格式不正确，应为 yyyy-MM-dd HH:mm:ss");
        }
    }

    /**
     * LIKE 字面量转义：用户输入的 \、%、_ 不作为通配符。
     */
    private static String escapeLike(String keyword) {
        StringBuilder sb = new StringBuilder(keyword.length() + 8);
        for (int i = 0; i < keyword.length(); i++) {
            char c = keyword.charAt(i);
            if (c == '\\' || c == '%' || c == '_') {
                sb.append('\\');
            }
            sb.append(c);
        }
        return sb.toString();
    }
}
