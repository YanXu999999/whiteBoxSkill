// level-whitebox 第三人称测试角色（跑关测试用，不是正式玩法蓝图）。
// 由 new_project.py 装进新工程；数值来自 WBTestCharacterMetrics.h（按 metrics 生成）。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "WBTestCharacter.generated.h"

class USpringArmComponent;
class UCameraComponent;
class UInputComponent;

UCLASS()
class AWBTestCharacter : public ACharacter
{
	GENERATED_BODY()

public:
	AWBTestCharacter();

	virtual void Tick(float DeltaSeconds) override;
	virtual void BeginPlay() override;
	virtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;

	// 相机：弹簧臂 + 跟随相机（对账脚本读 camera_boom.target_arm_length）
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "WBTest|Camera")
	TObjectPtr<USpringArmComponent> CameraBoom;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "WBTest|Camera")
	TObjectPtr<UCameraComponent> FollowCamera;

	// ---- metrics 驱动的读数（对账脚本读 CDO 上的这些值） ----
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float WalkSpeed = 600.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float RunSpeed = 900.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float JumpZVelocity = 420.f;

	/** 重力加速度（cm/s^2，负数）；UE 的 GravityScale = |Gravity| / 980 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float Gravity = -1960.f;

	/** 顶点零重力窗时长（秒） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float ApexHangTime = 0.2f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float MaxStep = 45.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float MaxSlopeDeg = 44.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "WBTest|Metrics")
	float CameraArm = 300.f;

private:
	// 输入
	void MoveForward(float Value);
	void MoveRight(float Value);
	void Turn(float Value);
	void LookUp(float Value);
	void OnJumpPressed();
	void OnJumpReleased();
	void OnSprintPressed();
	void OnSprintReleased();
	void OnCrouchPressed();
	void OnCrouchReleased();

	// 3C
	void UpdateLocomotionSpeed();
	void UpdateApexHang(float DeltaSeconds);

private:
	bool bWantsToSprint = false;
	bool bWantsToCrouch = false;
	bool bApexHangUsed = false;
	bool bApexHangActive = false;
	float ApexHangRemaining = 0.f;
	float BaseGravityScale = 2.f;
};
