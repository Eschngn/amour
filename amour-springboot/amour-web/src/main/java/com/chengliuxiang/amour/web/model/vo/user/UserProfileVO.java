package com.chengliuxiang.amour.web.model.vo.user;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;
import java.util.Set;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserProfileVO {
    private String amourId;
    private String username;
    private String displayName;
    private String avatar;
    private boolean passwordSet;
    /** 已绑定邮箱；未绑定时为 null。不包含验证码、密码等任何凭证。 */
    private String email;
    private LocalDateTime usernameChangeAvailableAt;
    private Set<String> permissions;
}
