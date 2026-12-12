package com.chengliuxiang.amour.web.model.vo.space;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.Size;

/**
 * 设置 / 更换情侣空间封面照片。
 *
 * <p>封面照片保存在 couple_space.cover_image，是空间级唯一事实来源；
 * 允许传空字符串表示「清除封面」，此时前端回退到默认封面样式。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SpaceHomeCoverSaveReqVO {

    /**
     * 封面图片地址：必须是服务端上传接口返回的 http(s) 地址或以 / 开头的站内路径。
     */
    @Size(max = 500, message = "封面照片地址过长")
    private String coverImage;
}
