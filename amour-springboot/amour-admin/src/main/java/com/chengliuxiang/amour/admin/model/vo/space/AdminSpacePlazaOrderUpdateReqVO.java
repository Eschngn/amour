package com.chengliuxiang.amour.admin.model.vo.space;

import lombok.Data;

import java.util.List;

/**
 * 批量保存广场排序优先级。
 */
@Data
public class AdminSpacePlazaOrderUpdateReqVO {

    private List<Item> items;

    @Data
    public static class Item {

        private Long spaceId;

        private Integer priority;
    }
}
