package com.chengliuxiang.amour.admin.model.vo.space;

import lombok.Data;

import javax.validation.constraints.NotNull;

/**
 * 调整恋爱广场开关请求。
 */
@Data
public class AdminSpacePlazaSwitchUpdateReqVO {

    @NotNull(message = "开关状态不能为空")
    private Boolean enabled;
}
