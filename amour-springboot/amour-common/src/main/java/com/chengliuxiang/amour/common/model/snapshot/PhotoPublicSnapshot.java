package com.chengliuxiang.amour.common.model.snapshot;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * 照片公开快照。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PhotoPublicSnapshot {

    private Long photoId;

    private Long photoCategoryId;

    private String categoryName;

    private String title;

    private String description;

    /** 封面派生值，等价于 images 的第一张；历史快照可能只带该字段。 */
    private String url;

    /**
     * 相册笔记图片集合，顺序即展示顺序，images[0] 即封面。
     *
     * <p>历史已发布快照没有该字段：读取侧按 {@code [url]} 兼容回退。</p>
     */
    private List<String> images;

    private String takenTime;

    /** 时间展示精度：历史快照缺失时按 true（展示日期和时间）兼容。 */
    private Boolean showTime;

    private String location;

    private Integer sortOrder;

    private Boolean cover;
}
