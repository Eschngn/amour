package com.chengliuxiang.amour.web.model.vo.gallery;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 恋爱广场公开照片。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class GalleryPhotoVO {

    private Long photoId;

    private String title;

    private String description;

    /** 封面派生值，等价于 images 的第一张，保留以兼容既有读取方。 */
    private String url;

    /** 相册笔记图片集合，顺序即展示顺序，images[0] 即封面。 */
    private List<String> images;

    private LocalDateTime takenTime;

    /** 时间展示精度：false 表示仅展示日期。 */
    private Boolean showTime;

    private String location;

    private Boolean isCover;
}
