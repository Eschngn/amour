package com.chengliuxiang.amour.web.model.vo.photo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.Size;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 用户端新增/编辑照片。
 *
 * <p>visibility 不传时默认仅空间成员可见；显式传 1 需要空间已完成两人绑定。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PhotoSaveReqVO {

    private Long id;

    private Long photoCategoryId;

    @Size(max = 100, message = "照片标题不能超过 100 个字符")
    private String title;

    @Size(max = 500, message = "照片描述不能超过 500 个字符")
    private String description;

    /**
     * 旧单图字段：客户端可以不传或忽略。
     *
     * <p>服务端一律以 {@code images[0]} 覆盖写入 photo.url，该字段只在 images 为空时
     * 作为旧客户端单图笔记的兼容输入。</p>
     */
    @Size(max = 500, message = "图片地址不能超过 500 个字符")
    private String url;

    /**
     * 相册笔记图片集合，顺序即展示顺序，{@code images[0]} 即封面。
     *
     * <p>1..9 张；服务端会再次校验数量、单张长度与地址格式。</p>
     */
    @Size(max = 9, message = "相册最多 9 张图片")
    private List<String> images;

    private LocalDateTime takenTime;

    /**
     * 时间展示精度：true-展示日期和时间 false-仅展示日期。
     * 编辑时不传表示保留原记录选项；新建时不传默认 true。
     */
    private Boolean showTime;

    @Size(max = 100, message = "拍摄地点不能超过 100 个字符")
    private String location;

    private Integer sortOrder;

    private Boolean isCover;

    private Integer visibility;
}
