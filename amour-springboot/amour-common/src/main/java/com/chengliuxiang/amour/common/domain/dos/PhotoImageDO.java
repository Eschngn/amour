package com.chengliuxiang.amour.common.domain.dos;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 相册笔记图片：一条 photo 记录（笔记）下的一张图片。
 *
 * <p>photo 行语义已降级为「笔记」，其 url 列只作为封面派生值（= 本表 sort_order 最小的图片）。
 * 本表不设 is_deleted：保存笔记时按 photo_id 整组替换（先删后插），
 * 因为图片行不存在外部按 id 引用的场景；媒体文件不物理删除，与仓库既有策略一致。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("photo_image")
public class PhotoImageDO {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 所属相册笔记 ID。 */
    private Long photoId;

    /** 所属情侣空间 ID：由服务端从笔记行写入，不接受客户端传入。 */
    private Long spaceId;

    /** 图片 URL。 */
    private String url;

    /** 笔记内展示顺序，数值越小越靠前；0 即封面。 */
    private Integer sortOrder;

    private LocalDateTime createTime;

    private LocalDateTime updateTime;
}
