package com.chengliuxiang.amour.web.model.vo.user;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import javax.validation.constraints.NotBlank;
import javax.validation.constraints.Size;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UpdateUserProfileReqVO {

    /**
     * 用户名格式只在「实际发生变更」时由 UserProfileServiceImpl 校验。
     *
     * <p>历史账号可能存在不符合新规则的用户名；保留旧用户名仅修改昵称时不能被拒。</p>
     */
    @NotBlank(message = "用户名不能为空")
    private String username;

    @NotBlank(message = "展示名称不能为空")
    @Size(max = 20, message = "展示名称不能超过 20 个字符")
    private String displayName;

}
