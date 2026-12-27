package com.chengliuxiang.amour.admin.controller;

import com.chengliuxiang.amour.admin.model.vo.space.AdminSpaceDetailReqVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpaceDetailRspVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePageReqVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePageRspVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePlazaOrderItemVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePlazaOrderPageReqVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePlazaOrderRspVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePlazaOrderUpdateReqVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePlazaSwitchUpdateReqVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpacePlazaSwitchVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpaceRestoreReqVO;
import com.chengliuxiang.amour.admin.model.vo.space.AdminSpaceRestoreRspVO;
import com.chengliuxiang.amour.admin.service.AdminSpaceService;
import com.chengliuxiang.amour.common.aspect.ApiOperationLog;
import com.chengliuxiang.amour.common.model.PageResult;
import com.chengliuxiang.amour.common.utils.Response;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.annotation.Resource;

/**
 * 后台情侣空间查询、详情与人工恢复。
 *
 * <p>访问权限由 {@code AdminTokenFilter} 认证平台管理员，
 * 细粒度授权由 {@code AdminPermissionInterceptor} 与 Service 层共同校验。</p>
 */
@RestController
@RequestMapping("/admin/space")
@Validated
public class AdminSpaceController {

    @Resource
    private AdminSpaceService adminSpaceService;

    @PostMapping("/list")
    @ApiOperationLog(description = "查询情侣空间分页数据（后台）")
    public Response<PageResult<AdminSpacePageRspVO>> list(@RequestBody AdminSpacePageReqVO reqVO) {
        return adminSpaceService.findSpacePage(reqVO);
    }

    @PostMapping("/detail")
    public Response<AdminSpaceDetailRspVO> detail(@Validated @RequestBody AdminSpaceDetailReqVO reqVO) {
        return adminSpaceService.findSpaceDetail(reqVO);
    }

    @PostMapping("/restore")
    @ApiOperationLog(description = "人工恢复双方已解绑的情侣空间")
    public Response<AdminSpaceRestoreRspVO> restore(@RequestBody @Validated AdminSpaceRestoreReqVO reqVO) {
        return adminSpaceService.restoreSpace(reqVO);
    }

    /**
     * 恋爱广场排序：按实际展示顺序分页返回当前公开空间。
     *
     * <p>只读管理员使用 admin:space:query 即可查看。</p>
     */
    @PostMapping("/plaza-order/list")
    @ApiOperationLog(description = "查询恋爱广场排序（后台）")
    public Response<PageResult<AdminSpacePlazaOrderItemVO>> plazaOrderList(
            @RequestBody AdminSpacePlazaOrderPageReqVO reqVO) {
        return adminSpaceService.findPlazaOrderPage(reqVO);
    }

    /**
     * 批量保存广场排序优先级，需要独立的 admin:space:plaza-order 写权限。
     */
    @PostMapping("/plaza-order/update")
    @ApiOperationLog(description = "调整恋爱广场排序（后台）")
    public Response<AdminSpacePlazaOrderRspVO> updatePlazaOrder(
            @RequestBody AdminSpacePlazaOrderUpdateReqVO reqVO) {
        return adminSpaceService.updatePlazaOrder(reqVO);
    }

    /**
     * 恢复默认排序（全部公开空间优先级重置为 0）。
     */
    @PostMapping("/plaza-order/reset")
    @ApiOperationLog(description = "恢复恋爱广场默认排序（后台）")
    public Response<AdminSpacePlazaOrderRspVO> resetPlazaOrder() {
        return adminSpaceService.resetPlazaOrder();
    }

    /**
     * 查询恋爱广场模块总开关。
     *
     * <p>只读管理员使用 admin:space:query 即可查看。</p>
     */
    @PostMapping("/plaza-switch/query")
    @ApiOperationLog(description = "查询恋爱广场开关（后台）")
    public Response<AdminSpacePlazaSwitchVO> findPlazaSwitch() {
        return adminSpaceService.findPlazaSwitch();
    }

    /**
     * 调整恋爱广场模块总开关，需要独立的 admin:space:plaza-switch 写权限。
     */
    @PostMapping("/plaza-switch/update")
    @ApiOperationLog(description = "调整恋爱广场开关（后台）")
    public Response<AdminSpacePlazaSwitchVO> updatePlazaSwitch(
            @RequestBody @Validated AdminSpacePlazaSwitchUpdateReqVO reqVO) {
        return adminSpaceService.updatePlazaSwitch(reqVO);
    }
}
