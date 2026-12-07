package com.chengliuxiang.amour.common.domain.dos;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@TableName("couple_space")
public class CoupleSpaceDO {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String spaceCode;

    private String spaceName;

    private String description;

    private String coverImage;

    /**
     * 空间状态：0-等待绑定 1-正常 2-冻结 3-历史归档 4-删除等待期 5-已解绑（逻辑删除）
     * 6-已销毁（创建者在另一半加入前主动销毁，等待管理员从留档恢复）
     */
    private Integer status;

    /**
     * 空间可见性：0-私密 1-公开到恋爱广场
     */
    private Integer visibility;

    private LocalDateTime loveStartTime;

    private LocalDateTime publicAt;

    /**
     * 恋爱广场排序优先级：数字越大越靠前，0 表示未设置（按 publicAt DESC、id DESC 排序）。
     * 该值在空间转为私密或非正常状态时保留，重新公开后继续生效。
     */
    private Integer plazaSortPriority;

    private LocalDateTime archivedAt;

    private LocalDateTime deleteAfter;

    /**
     * 完成解绑（逻辑删除）时间，status=5 时写入；历史归档(status=3)不写该字段。
     */
    private LocalDateTime deletedAt;

    /**
     * 创建者在另一半加入前主动销毁空间的时间，status=6 时写入。
     * 销毁不是物理删除：空间与全部关联数据保留，等待管理员从留档恢复。
     */
    private LocalDateTime destroyedAt;

    private Long createdBy;

    /**
     * 空间工作版本号，每次空间基础信息或主页配置保存成功后递增。
     * 审核通过时用于判断待审核快照是否仍是最新版本。
     */
    private Integer revision;

    private LocalDateTime createTime;

    private LocalDateTime updateTime;
}
