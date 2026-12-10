package com.chengliuxiang.amour.web.model.vo.photo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;
import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PhotoPageItemVO {

    private Long id;

    private String title;

    private String description;

    private Long photoCategoryId;

    private String categoryName;

    /** 封面派生值，等价于 images 的第一张，保留以兼容既有读取方。 */
    private String url;

    /** 相册笔记图片集合，顺序即展示顺序，images[0] 即封面。 */
    private List<String> images;

    private LocalDateTime takenTime;

    /** 时间展示精度：true-日期和时间 false-仅日期。 */
    private Boolean showTime;

    private String location;
}
