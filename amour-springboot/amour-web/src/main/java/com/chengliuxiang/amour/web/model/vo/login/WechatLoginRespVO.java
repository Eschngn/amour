package com.chengliuxiang.amour.web.model.vo.login;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class WechatLoginRespVO {

    private String token;

    private String amourId;

    private String username;

    private String displayName;

    private String avatar;

    private boolean passwordSet;

    /** 前台模块展示权限，兼容现有前端；服务端不再做权限校验。 */
    private java.util.Set<String> permissions;

    /** 是否平台管理员（user.is_platform_admin），仅用于小程序端入口展示与客户端守卫。 */
    private Boolean platformAdmin;
}
