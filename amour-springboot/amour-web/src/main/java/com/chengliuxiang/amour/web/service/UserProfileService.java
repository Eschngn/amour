package com.chengliuxiang.amour.web.service;

import com.chengliuxiang.amour.common.utils.Response;
import com.chengliuxiang.amour.web.model.vo.user.BindEmailReqVO;
import com.chengliuxiang.amour.web.model.vo.user.ChangePasswordReqVO;
import com.chengliuxiang.amour.web.model.vo.user.ClearEmailReqVO;
import com.chengliuxiang.amour.web.model.vo.user.SendEmailCodeReqVO;
import com.chengliuxiang.amour.web.model.vo.user.UpdateUserProfileReqVO;
import com.chengliuxiang.amour.web.model.vo.user.UserProfileVO;
import org.springframework.web.multipart.MultipartFile;

public interface UserProfileService {
    Response<UserProfileVO> getProfile();

    Response<UserProfileVO> updateProfile(UpdateUserProfileReqVO reqVO);

    Response<UserProfileVO> uploadAvatar(MultipartFile file);

    Response<Void> changePassword(ChangePasswordReqVO reqVO);

    /**
     * 发送邮箱验证码：绑定或更换时发往待绑定的新地址，清除时发往当前已绑定地址。
     */
    Response<Void> sendEmailCode(SendEmailCodeReqVO reqVO);

    /**
     * 绑定或更换邮箱，必须通过发送到新地址的验证码验证。
     */
    Response<UserProfileVO> bindEmail(BindEmailReqVO reqVO);

    /**
     * 清除已绑定邮箱，必须通过发送到当前已绑定地址的验证码验证。
     */
    Response<UserProfileVO> clearEmail(ClearEmailReqVO reqVO);
}
