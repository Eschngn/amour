package com.chengliuxiang.amour.admin.service;

import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogDetailReqVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogDetailRspVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogPageReqVO;
import com.chengliuxiang.amour.admin.model.vo.operationlog.AdminOperationLogPageRspVO;
import com.chengliuxiang.amour.common.model.PageResult;
import com.chengliuxiang.amour.common.utils.Response;

/**
 * 管理端请求操作日志只读查询。
 */
public interface AdminOperationLogService {

    Response<PageResult<AdminOperationLogPageRspVO>> findPage(AdminOperationLogPageReqVO reqVO);

    Response<AdminOperationLogDetailRspVO> findDetail(AdminOperationLogDetailReqVO reqVO);
}
