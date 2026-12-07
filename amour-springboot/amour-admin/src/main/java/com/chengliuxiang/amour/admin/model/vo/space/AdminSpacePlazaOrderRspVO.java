package com.chengliuxiang.amour.admin.model.vo.space;

import lombok.Builder;
import lombok.Data;

/**
 * 广场排序写入结果。
 */
@Data
@Builder
public class AdminSpacePlazaOrderRspVO {

    /**
     * 实际更新的空间数量。
     */
    private Integer updatedCount;
}
