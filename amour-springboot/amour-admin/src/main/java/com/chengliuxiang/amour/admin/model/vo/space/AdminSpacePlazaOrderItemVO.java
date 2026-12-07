package com.chengliuxiang.amour.admin.model.vo.space;

import lombok.Builder;
import lombok.Data;

/**
 * 广场排序列表项：只包含排序需要的公开空间字段。
 */
@Data
@Builder
public class AdminSpacePlazaOrderItemVO {

    private Long spaceId;

    private String spaceCode;

    private String spaceName;

    /**
     * 当前优先级：数字越大越靠前，0 表示未设置。
     */
    private Integer priority;

    /**
     * 首次公开时间，用于解释同优先级时的默认顺序。
     */
    private String publicAt;
}
