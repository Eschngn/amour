package com.chengliuxiang.amour.web.model.vo.photo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 照片排序模式的轻量列表项：只保留识别与展示所需字段。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PhotoSortItemVO {

    private Long id;

    private Long photoCategoryId;

    private String title;

    /** 封面派生值，等价于 images 的第一张，保留以兼容既有读取方。 */
    private String url;

    /** 相册笔记图片集合，顺序即展示顺序，images[0] 即封面。 */
    private List<String> images;

    private LocalDateTime takenTime;

    /** 分类内排序值。 */
    private Integer sortOrder;

    /** 跨分类的全局排序值。 */
    private Integer globalSortOrder;
}
