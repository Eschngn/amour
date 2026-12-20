package com.chengliuxiang.amour.admin.model.vo.operationlog;

import lombok.Data;

import javax.validation.constraints.NotNull;

@Data
public class AdminOperationLogDetailReqVO {

    @NotNull(message = "日志ID不能为空")
    private Long id;
}
