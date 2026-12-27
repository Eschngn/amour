package com.chengliuxiang.amour.admin.model.vo.space;

import lombok.Builder;
import lombok.Data;

/**
 * 恋爱广场开关状态。
 */
@Data
@Builder
public class AdminSpacePlazaSwitchVO {

    /**
     * true 表示开启，false 表示关闭。
     */
    private Boolean enabled;
}
