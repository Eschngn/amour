package com.chengliuxiang.amour.web.model.vo.gallery;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 恋爱广场开关状态。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class GallerySwitchVO {

    /** true 表示恋爱广场开启，false 表示已关闭。 */
    private Boolean enabled;
}
