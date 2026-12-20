package com.chengliuxiang.amour.admin.controller;

import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogDetailReqVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogDetailRspVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogPageReqVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogPageRspVO;
import com.chengliuxiang.amour.admin.service.AdminOperationLogService;
import com.chengliuxiang.amour.common.aspect.ApiOperationLog;
import com.chengliuxiang.amour.common.model.PageResult;
import com.chengliuxiang.amour.common.utils.Response;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.annotation.Resource;

/**
 * 管理台操作日志只读查询（请求操作日志表）。权限与认证由
 * {@code AdminTokenFilter} + {@code AdminPermissionInterceptor} 统一处理，映射到 admin:audit:query。
 */
@RestController
@RequestMapping("/admin/operation-log")
public class AdminOperationLogController {

    @Resource
    private AdminOperationLogService adminOperationLogService;

    @PostMapping("/list")
    @ApiOperationLog(description = "查询操作日志分页数据")
    public Response<PageResult<AdminOperationLogPageRspVO>> list(
            @RequestBody AdminOperationLogPageReqVO reqVO) {
        return adminOperationLogService.findPage(reqVO);
    }

    @PostMapping("/detail")
    @ApiOperationLog(description = "查询操作日志详情")
    public Response<AdminOperationLogDetailRspVO> detail(
            @Validated @RequestBody AdminOperationLogDetailReqVO reqVO) {
        return adminOperationLogService.findDetail(reqVO);
    }
}
